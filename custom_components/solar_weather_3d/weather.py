"""Client Open-Meteo avec cache disque mensuel (miroir de core/weather.js).

Le rayonnement vient du satellite pour les heures écoulées qu'il couvre, sinon de l'archive ou de la prévision.

Contrat de sortie : [{t, ghi, dni, dhi, cloud_low, cloud_mid, cloud_high, temp, precip, snow}], t = début d'heure (ms UTC).
"""
from __future__ import annotations

import asyncio
import json
import os
import time
from datetime import datetime, timedelta, timezone

HOUR = 3600
HOURLY = ("shortwave_radiation,direct_normal_irradiance,diffuse_radiation,temperature_2m,"
          "cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation,snowfall")


class RateLimited(Exception):
    pass


def from_open_meteo(j: dict) -> list[dict]:
    h, out = j["hourly"], []
    for i, ts in enumerate(h["time"]):
        if h["shortwave_radiation"][i] is None:
            continue
        t = int(datetime.fromisoformat(ts).replace(tzinfo=timezone.utc).timestamp() * 1000) - HOUR * 1000  # étiquette = fin d'heure
        out.append({"t": t, "ghi": h["shortwave_radiation"][i], "dni": h["direct_normal_irradiance"][i], "dhi": h["diffuse_radiation"][i],
                    "cloud_low": h["cloud_cover_low"][i], "cloud_mid": h["cloud_cover_mid"][i], "cloud_high": h["cloud_cover_high"][i],
                    "temp": h["temperature_2m"][i], "precip": h["precipitation"][i], "snow": h["snowfall"][i]})
    return out


def with_satellite(rows: list[dict], j: dict, now: float) -> list[dict]:
    """Remplace le rayonnement des heures écoulées par la mesure satellite, quand elle est complète."""
    h, sat = j["hourly"], {}
    for ts, ghi, dni, dhi in zip(h["time"], h["shortwave_radiation"], h["direct_normal_irradiance"], h["diffuse_radiation"]):
        end = int(datetime.fromisoformat(ts).replace(tzinfo=timezone.utc).timestamp())
        if None not in (ghi, dni, dhi) and end <= now:
            sat[(end - HOUR) * 1000] = {"ghi": ghi, "dni": dni, "dhi": dhi}
    return [{**r, **sat.get(r["t"], {})} for r in rows]


async def _satellite(session, lat: float, lon: float, a: datetime, b: datetime, now: float):
    last = min(b, datetime.fromtimestamp(now, timezone.utc))
    url = (f"https://satellite-api.open-meteo.com/v1/archive?latitude={lat}&longitude={lon}"
           f"&hourly={','.join(HOURLY.split(',')[:3])}&models=satellite_radiation_seamless&timezone=UTC"
           f"&start_date={a:%Y-%m-%d}&end_date={last:%Y-%m-%d}")

    async def fetch():
        async with session.get(url) as r:
            r.raise_for_status()
            return await r.json()

    try:
        j = await asyncio.wait_for(fetch(), 20)
        return j if "hourly" in j else None
    except Exception:  # complément facultatif : sans lui, l'archive et la prévision suffisent
        return None


def month_chunks(start_ms: int, end_ms: int):
    s = datetime.fromtimestamp(start_ms / 1000, timezone.utc)
    y, m = s.year, s.month
    while True:
        a = datetime(y, m, 1, tzinfo=timezone.utc)
        b = (datetime(y + (m == 12), m % 12 + 1, 1, tzinfo=timezone.utc) - timedelta(days=1))
        if a.timestamp() * 1000 > end_ms:
            return
        yield f"{y}-{m:02d}", a, b
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def _read(path: str):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _write(path: str, data: dict) -> None:
    with open(path, "w") as f:
        json.dump(data, f)


async def get_weather(session, cache_dir: str, lat: float, lon: float, start_ms: int, end_ms: int, now: float | None = None):
    """Mois terminés (> 7 j) conservés sans limite ; mois courant 3 h. Sur 429 : cache périmé, sinon RateLimited."""
    now = now or time.time()
    await asyncio.to_thread(os.makedirs, cache_dir, exist_ok=True)  # pas d'accès disque dans la boucle de HA
    rows: list[dict] = []
    for key, a, b in month_chunks(start_ms, end_ms):
        path = os.path.join(cache_dir, f"om3_{lat:.3f}_{lon:.3f}_{key}.json")
        done = b.timestamp() < now - 7 * 86400
        data = None
        hit = await asyncio.to_thread(_read, path)
        if hit is not None:
            # définitif seulement s'il a été lu après la fin du mois ; resté sans réponse du satellite, il est redemandé
            final = done and hit.get("sat") and hit["at"] > b.timestamp() + 8 * 86400
            if final or now - hit["at"] < 3 * HOUR:
                data = hit["rows"]
        if data is None:
            recent = b.timestamp() >= now - 5 * 86400
            common = f"latitude={lat}&longitude={lon}&hourly={HOURLY}&timezone=UTC"
            if recent:
                days = min(92, int((now - a.timestamp()) / 86400) + 2)
                url = f"https://api.open-meteo.com/v1/forecast?{common}&past_days={days}&forecast_days=2"
            else:
                url = f"https://archive-api.open-meteo.com/v1/archive?{common}&start_date={a:%Y-%m-%d}&end_date={b:%Y-%m-%d}"
            satellite = asyncio.ensure_future(_satellite(session, lat, lon, a, b, now))
            try:
                for k in range(3):
                    async with session.get(url) as r:
                        if r.status == 429:
                            body = await r.text()
                            if "daily" in body.lower() or k == 2:
                                raise RateLimited("Open-Meteo : quota dépassé")
                            await asyncio.sleep(5 * 2 ** k)
                            continue
                        r.raise_for_status()
                        data = from_open_meteo(await r.json())
                        sat = await satellite
                        if sat:
                            data = with_satellite(data, sat, now)
                        await asyncio.to_thread(_write, path, {"at": now, "rows": data, "sat": bool(sat)})
                        break
            except RateLimited:
                if hit is None:
                    raise
                data = hit["rows"]
            finally:
                satellite.cancel()  # sans effet s'il est terminé
        rows += [r for r in data if a.timestamp() * 1000 <= r["t"] < (b.timestamp() + 86400) * 1000]
    seen, out = set(), []
    for r in sorted(rows, key=lambda r: r["t"]):
        if start_ms <= r["t"] <= end_ms + 23 * HOUR * 1000 and r["t"] not in seen:
            seen.add(r["t"]); out.append(r)
    return out
