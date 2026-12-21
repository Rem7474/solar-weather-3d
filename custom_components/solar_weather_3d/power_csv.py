"""Import d'un export APsystems « date;heure;datetime;energie_kWh » (heure locale Europe/Paris, début d'heure, virgule décimale).

L'énergie d'une heure en kWh vaut la puissance moyenne en kW de cette heure : p_w = kWh × 1000. Sans dépendance Home Assistant.
"""
from __future__ import annotations

import glob
import os
import re
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

PARIS = ZoneInfo("Europe/Paris")


def is_energy_csv(text: str) -> bool:
    return bool(re.search(r"energie[_ ]?kwh", text.lstrip("\ufeff").split("\n", 1)[0], re.I))


def parse_energy_csv(text: str) -> list[dict]:
    lines = text.lstrip("\ufeff").strip().splitlines()
    if not lines:
        return []
    sep = ";" if ";" in lines[0] else ","
    cols = [c.strip().lower() for c in lines[0].split(sep)]
    ie = next((i for i, c in enumerate(cols) if c.startswith("energie")), -1)
    idt = cols.index("datetime") if "datetime" in cols else -1
    if ie < 0:
        return []
    by: dict[int, float] = {}
    for line in lines[1:]:
        c = line.split(sep)
        if len(c) <= ie:
            continue
        try:
            kwh = float(c[ie].replace(",", "."))
            m = re.search(r"(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2})", c[idt]) if idt >= 0 and idt < len(c) else None
            if m:
                y, mo, d, h = (int(g) for g in m.groups())
            else:
                dm = re.search(r"(\d{4})-(\d{2})-(\d{2})", c[0])
                y, mo, d, h = int(dm[1]), int(dm[2]), int(dm[3]), int(c[1])
            local = datetime(y, mo, d, h, tzinfo=PARIS)
        except (ValueError, TypeError, IndexError):
            continue
        t = int(local.astimezone(timezone.utc).timestamp() * 1000)
        by[t] = round(kwh * 1000, 3)
    return [{"t": t, "p_w": p} for t, p in sorted(by.items())]


def load_dir(folder: str) -> list[dict]:
    """Tous les *.csv d'un dossier au format énergie ; en cas de doublon d'une heure, le dernier fichier gagne."""
    by: dict[int, dict] = {}
    for path in sorted(glob.glob(os.path.join(folder, "*.csv"))):
        try:
            with open(path, encoding="utf-8-sig") as f:
                text = f.read()
        except OSError:
            continue
        if is_energy_csv(text):
            for r in parse_energy_csv(text):
                by[r["t"]] = r
    return [by[t] for t in sorted(by)]


def align_to_reference(rows: list[dict], ref: list[dict], max_shift: int = 3) -> tuple[list[dict], dict]:
    """Même algorithme que core/powercsv.js : décalage horaire mensuel qui colle le mieux aux statistiques de HA."""
    rp = {x["t"]: x["p_w"] for x in ref}
    months: dict[str, list[dict]] = {}
    for x in rows:
        months.setdefault(datetime.fromtimestamp(x["t"] / 1000, timezone.utc).strftime("%Y-%m"), []).append(x)
    shifts, out = {}, []
    for m, lst in months.items():
        mp = {x["t"]: x["p_w"] for x in lst}

        def err(k):
            e = n = 0
            for t, p in rp.items():
                if datetime.fromtimestamp(t / 1000, timezone.utc).strftime("%Y-%m") != m:
                    continue
                c = mp.get(t + k * 3_600_000)
                if c is None or (c < 5 and p < 5):
                    continue
                e += abs(c - p)
                n += 1
            return (e / n if n else float("inf")), n

        base_e, _ = err(0)
        best, be, bn = 0, base_e, 0
        for k in range(-max_shift, max_shift + 1):
            if k:
                e, n = err(k)
                if e < be:
                    best, be, bn = k, e, n
        shift = best if best and bn >= 12 and be <= 0.5 * base_e else 0
        if shift:
            shifts[m] = shift
        out += [{**x, "t": x["t"] - shift * 3_600_000} if shift else x for x in lst]
    return sorted(out, key=lambda r: r["t"]), shifts
