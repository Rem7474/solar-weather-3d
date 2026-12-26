"""Import d'un export APsystems « date;heure;datetime;energie_kWh » (heure locale Europe/Paris, début d'heure, virgule décimale).

L'énergie d'une heure en kWh vaut la puissance moyenne en kW de cette heure : p_w = kWh × 1000. Sans dépendance Home Assistant.
"""
from __future__ import annotations

import glob
import os
import re
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

try:
    from .power_bins import bin_power
except ImportError:  # chargé hors paquet (tests)
    import importlib.util as _u
    _s = _u.spec_from_file_location("power_bins", os.path.join(os.path.dirname(__file__), "power_bins.py"))
    _m = _u.module_from_spec(_s); _s.loader.exec_module(_m); bin_power = _m.bin_power

PARIS = ZoneInfo("Europe/Paris")


def _head(text: str) -> str:
    return text.lstrip("\ufeff").split("\n", 1)[0]


def is_energy_csv(text: str) -> bool:
    h = _head(text)
    return bool(re.search(r"energie[_ ]?kwh", h, re.I)) and not re.search(r"puissance", h, re.I)


def is_power_csv(text: str) -> bool:
    h = _head(text)
    return bool(re.search(r"puissance_w", h, re.I)) and bool(re.search(r"datetime", h, re.I))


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


def parse_power_csv(text: str) -> list[list]:
    """Format 5 min « datetime;puissance_W;energie_kWh » → points [[t_ms UTC, W]] triés."""
    lines = text.lstrip("\ufeff").strip().splitlines()
    if not lines:
        return []
    sep = ";" if ";" in lines[0] else ","
    cols = [c.strip().lower() for c in lines[0].split(sep)]
    idt = cols.index("datetime") if "datetime" in cols else -1
    ip = next((i for i, c in enumerate(cols) if c.startswith("puissance")), -1)
    if idt < 0 or ip < 0:
        return []
    by: dict[int, float] = {}
    for line in lines[1:]:
        c = line.split(sep)
        try:
            m = re.search(r"(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?", c[idt])
            w = float(c[ip].replace(",", "."))
            y, mo, d, h, mi, sec = (int(g or 0) for g in m.groups())
            t = int(datetime(y, mo, d, h, mi, sec, tzinfo=PARIS).astimezone(timezone.utc).timestamp() * 1000)
        except (AttributeError, ValueError, IndexError):
            continue
        by[t] = w
    return [[t, w] for t, w in sorted(by.items())]


def hourly_from_points(points: list) -> list[dict]:
    if not points:
        return []
    H = 3_600_000
    start, end = points[0][0] // H * H, -(-points[-1][0] // H) * H + H
    return [{"t": r["t"], "p_w": r["p_w"]} for r in bin_power({"x": points}, start, end, H, 0.6)["rows"]]


def shift_points(points: list, shifts: dict) -> list:
    if not shifts:
        return points
    return [[t - shifts.get(datetime.fromtimestamp(t / 1000, timezone.utc).strftime("%Y-%m"), 0) * 3_600_000, v] for t, v in points]


def fine_from_points(points: list, step: int = 300_000) -> dict:
    if not points:
        return {"rows": [], "intervals": {}, "dropped": 0}
    return bin_power({"fichier": points}, points[0][0] // step * step, -(-points[-1][0] // step) * step + step, step)


_CACHE: dict = {}
_FINE: dict = {}


def fine_cached(points: list, shifts: dict, step: int) -> dict:
    """Pas fins de tout l'export, calculés une fois par fichier lu, recalage et pas (chaque jour demandé s'y découpe)."""
    key = (tuple(sorted(shifts.items())), step)
    hit = _FINE.get(key)
    if hit is None or hit[0] is not points:
        _FINE[key] = hit = (points, fine_from_points(shift_points(points, shifts), step))
    return hit[1]


def load_dir_full(folder: str) -> tuple[list[dict], list]:
    """Comme _load_dir_full, relu seulement quand un fichier change."""
    key = tuple((p, os.path.getmtime(p), os.path.getsize(p)) for p in sorted(glob.glob(os.path.join(folder, "*.csv"))))
    hit = _CACHE.get(folder)
    if hit is None or hit[0] != key:
        _CACHE[folder] = hit = (key, _load_dir_full(folder))
    return hit[1]


def _load_dir_full(folder: str) -> tuple[list[dict], list]:
    """(lignes horaires, points bruts à 5 min) de tous les *.csv reconnus ; doublon : le dernier fichier gagne."""
    by: dict[int, dict] = {}
    pts: dict[int, list] = {}
    for path in sorted(glob.glob(os.path.join(folder, "*.csv"))):
        try:
            with open(path, encoding="utf-8-sig") as f:
                text = f.read()
        except OSError:
            continue
        if is_power_csv(text):
            points = parse_power_csv(text)
            for p in points:
                pts[p[0]] = p
            for r in hourly_from_points(points):
                by[r["t"]] = r
        elif is_energy_csv(text):
            for r in parse_energy_csv(text):
                by[r["t"]] = r
    return [by[t] for t in sorted(by)], [pts[t] for t in sorted(pts)]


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


def describe_dir(folder: str) -> dict:
    """Diagnostic : fichiers présents dans le dossier d'import et format reconnu."""
    out = {"dir": folder, "exists": os.path.isdir(folder), "files": []}
    for path in sorted(glob.glob(os.path.join(folder, "*"))):
        item = {"name": os.path.basename(path), "format": None, "rows": 0}
        try:
            with open(path, encoding="utf-8-sig") as f:
                text = f.read()
            if is_power_csv(text):
                item["format"], item["rows"] = "5min", len(parse_power_csv(text))
            elif is_energy_csv(text):
                item["format"], item["rows"] = "horaire", len(parse_energy_csv(text))
        except (OSError, UnicodeDecodeError):
            item["format"] = "illisible"
        out["files"].append(item)
    return out
