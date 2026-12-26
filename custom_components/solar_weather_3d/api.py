"""Vues HTTP (authentifiées par HA) : config, relief, plan, météo, puissance mesurée (statistiques à long terme)."""
from __future__ import annotations

import asyncio
import logging
import json
import os
from datetime import datetime, timezone

from aiohttp import web

from homeassistant.components.http import HomeAssistantView
from homeassistant.components.recorder import get_instance
from homeassistant.components.recorder.history import get_significant_states
from homeassistant.components.recorder.statistics import statistics_during_period
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.storage import Store

from . import terrain_gen
from .calib import clean_calibration
from .power_bins import bin_power
from .power_csv import align_to_reference, describe_dir, fine_cached, load_dir_full, shift_points
from .const import API_URL, DOMAIN, CONF_ARRAYS, CONF_INVERTER_W, CONF_LAT, CONF_LON, CONF_POWER_ENTITIES, CONF_TEMP_ENTITIES
from .weather import RateLimited, get_weather

_LOGGER = logging.getLogger(__name__)


class _Base(HomeAssistantView):
    requires_auth = True

    def __init__(self, hass: HomeAssistant, entry=None) -> None:
        self.hass = hass
        self.dir = hass.config.path("solar_weather_3d")

    @property
    def d(self):
        # les routes ne sont enregistrées qu'une fois : on relit toujours l'entrée courante (rechargement, réinstallation)
        entries = self.hass.config_entries.async_entries(DOMAIN)
        return {**entries[0].data} if entries else {}

    def point(self):
        return float(self.d[CONF_LAT]), float(self.d[CONF_LON])


class ConfigView(_Base):
    url, name = f"{API_URL}/config", "api:solar_weather_3d:config"

    async def get(self, request):
        d = self.d
        return self.json({"lat": float(d[CONF_LAT]), "lon": float(d[CONF_LON]), "arrays": d.get(CONF_ARRAYS, []),
                          "inverterW": float(d.get(CONF_INVERTER_W) or 0) or None, "defaultMode": "live" if d.get(CONF_POWER_ENTITIES) else "reel",
                          "capabilities": {"measure": bool(d.get(CONF_POWER_ENTITIES)), "editLocation": False, "geocode": False}})


class CalibrationView(_Base):
    """Obstacles et facteur d'échelle enregistrés (lecture : tout utilisateur ; écriture : administrateur)."""
    url, name = f"{API_URL}/calibration", "api:solar_weather_3d:calibration"

    def _store(self):
        return Store(self.hass, 1, "solar_weather_3d.calibration")

    async def get(self, request):
        return self.json(clean_calibration(await self._store().async_load()))

    async def put(self, request):
        user = request.get("hass_user")
        if user is None or not user.is_admin:
            return self.json({"error": "réservé aux administrateurs"}, 403)
        try:
            body = await request.json()
        except ValueError:
            return self.json({"error": "JSON invalide"}, 400)
        cal = clean_calibration(body)
        await self._store().async_save(cal)
        return self.json(cal)


class TerrainView(_Base):
    """Relief et plan générés une fois (exécuteur : 1 requête/s côté IGN), puis servis depuis le cache disque."""
    url, name = API_URL + "/{kind}", "api:solar_weather_3d:terrain"
    _job: asyncio.Task | None = None

    async def get(self, request, kind):
        if kind not in ("terrain", "map"):
            return self.json({"error": "inconnu"}, 404)
        lat, lon = self.point()
        path = os.path.join(self.dir, f"{kind}.json")
        if not os.path.exists(path) or not os.path.exists(os.path.join(self.dir, "meta.json")) or self._stale(lat, lon) \
                or not await self.hass.async_add_executor_job(terrain_gen.is_current, os.path.join(self.dir, "terrain.json")):
            if TerrainView._job is None or TerrainView._job.done():
                TerrainView._job = self.hass.async_create_task(self._build(lat, lon))
            if TerrainView._job.done() and TerrainView._job.exception():
                err = str(TerrainView._job.exception()); TerrainView._job = None
                return self.json({"error": err}, 502)
            return self.json({"status": "generating"}, 202)
        return web.Response(body=await self.hass.async_add_executor_job(lambda: open(path, "rb").read()), content_type="application/json",
                            headers={"Cache-Control": "private, max-age=86400"})

    def _stale(self, lat, lon):
        try:
            m = json.load(open(os.path.join(self.dir, "meta.json")))
            return abs(m["lat"] - lat) > 1e-6 or abs(m["lon"] - lon) > 1e-6
        except Exception:
            return True

    async def _build(self, lat, lon):
        def run():
            os.makedirs(self.dir, exist_ok=True)
            terrain_gen.generate(lat, lon, self.dir, force=True)
            json.dump({"lat": lat, "lon": lon}, open(os.path.join(self.dir, "meta.json"), "w"))
        await self.hass.async_add_executor_job(run)


class WeatherView(_Base):
    url, name = f"{API_URL}/weather", "api:solar_weather_3d:weather"

    async def get(self, request):
        lat, lon = self.point()
        q = request.query
        try:
            rows = await get_weather(async_get_clientsession(self.hass), os.path.join(self.dir, "weather"), lat, lon,
                                     int(float(q["start"])), int(float(q["end"])))
        except RateLimited as e:
            return self.json({"error": str(e)}, 429)
        return self.json(rows)


class PowerView(_Base):
    """Somme des statistiques horaires (moyenne) des capteurs de puissance ; température = max des capteurs fournis."""
    url, name = f"{API_URL}/power", "api:solar_weather_3d:power"

    async def get(self, request):
        d = self.d
        pw, tp = list(d.get(CONF_POWER_ENTITIES) or []), list(d.get(CONF_TEMP_ENTITIES) or [])
        if not pw and not os.path.isdir(os.path.join(self.dir, "import")):
            return self.json({"error": "aucune entité de puissance"}, 404)
        q = request.query
        start = datetime.fromtimestamp(float(q["start"]) / 1000, timezone.utc)
        end = datetime.fromtimestamp(float(q["end"]) / 1000 + 86400, timezone.utc)
        stats = (await get_instance(self.hass).async_add_executor_job(
            statistics_during_period, self.hass, start, end, set(pw + tp), "hour", None, {"mean"})) if pw else {}
        by: dict[int, dict] = {}
        for e in pw:
            for r in stats.get(e, []):
                t = int(r["start"] * 1000) if r["start"] < 1e11 else int(r["start"])
                o = by.setdefault(t, {"t": t, "p_w": 0.0}); o["p_w"] += r.get("mean") or 0.0
        for e in tp:
            for r in stats.get(e, []):
                t = int(r["start"] * 1000) if r["start"] < 1e11 else int(r["start"])
                if t in by and r.get("mean") is not None:
                    by[t]["temp_c"] = max(by[t].get("temp_c", -99), r["mean"])
        # exports APsystems déposés dans <config>/solar_weather_3d/import/*.csv : plus complets que les statistiques, prioritaires
        imported, _pts = await self.hass.async_add_executor_job(load_dir_full, os.path.join(self.dir, "import"))
        ref = [{"t": o["t"], "p_w": o["p_w"]} for o in by.values() if "p_w" in o]
        if imported and ref:  # l'heure du fichier (locale, sans fuseau) est recalée mois par mois sur les statistiques de HA
            imported, shifts = await self.hass.async_add_executor_job(align_to_reference, imported, ref)
            self.hass.data.setdefault(DOMAIN, {})["_csv_shifts"] = shifts
            if shifts:
                _LOGGER.info("Export APsystems : heure recalée %s", shifts)
        for r in imported:
            o = by.setdefault(r["t"], {"t": r["t"]})
            o["p_w"], o["src"] = r["p_w"], "csv"
        t0, t1 = int(float(q["start"])), int(float(q["end"])) + 86400_000
        return self.json(sorted((o for o in by.values() if t0 <= o["t"] <= t1 and "p_w" in o), key=lambda o: o["t"]))


class PowerNowView(_Base):
    """Puissance instantanée actuelle : somme des états courants des capteurs configurés (mode temps réel)."""
    url, name = f"{API_URL}/power_now", "api:solar_weather_3d:power_now"

    async def get(self, request):
        pw = list(self.d.get(CONF_POWER_ENTITIES) or [])
        if not pw:
            return self.json({"error": "aucune entité de puissance"}, 404)
        total, n, last = 0.0, 0, None
        for e in pw:
            st = self.hass.states.get(e)
            if st is None:
                continue
            try:
                v = float(st.state)
            except (TypeError, ValueError):
                continue
            if v != v or abs(v) == float("inf"):
                continue
            total, n = total + v, n + 1
            last = st.last_updated if last is None or st.last_updated > last else last
        if not n:
            return self.json({"error": "capteurs indisponibles"}, 404)
        now = datetime.now(timezone.utc)
        return self.json({"t": int(now.timestamp() * 1000), "p_w": round(total, 1), "n": n, "of": len(pw), "age_s": int((now - last).total_seconds())})


class ImportStatusView(_Base):
    """Fichiers présents dans <config>/solar_weather_3d/import/ et format reconnu (diagnostic)."""
    url, name = f"{API_URL}/import_status", "api:solar_weather_3d:import_status"

    async def get(self, request):
        return self.json(await self.hass.async_add_executor_job(describe_dir, os.path.join(self.dir, "import")))


class PowerFineView(_Base):
    """Historique brut du capteur de puissance (rétention du recorder), ramené à des pas réguliers avec contrôle de l'intervalle."""
    url, name = f"{API_URL}/power_fine", "api:solar_weather_3d:power_fine"

    async def get(self, request):
        pw = list(self.d.get(CONF_POWER_ENTITIES) or [])
        q = request.query
        now = datetime.now(timezone.utc)
        _rows, pts = await self.hass.async_add_executor_job(load_dir_full, os.path.join(self.dir, "import"))
        step = min(900, max(60, round(float(q.get("step", 300)) / 60) * 60)) * 1000
        csv = None
        if pts:  # export à 5 min déposé dans import/ : toute la période qu'il couvre, intervalle vérifié
            shifts = (self.hass.data.get(DOMAIN) or {}).get("_csv_shifts") or {}
            full = await self.hass.async_add_executor_job(fine_cached, pts, shifts, step)
            a, b = float(q.get("start", 0)), float(q.get("end", now.timestamp() * 1000))
            csv = {**full, "rows": [r for r in full["rows"] if a <= r["t"] < b]}
            first, last = shift_points([pts[0], pts[-1]], shifts)
            if first[0] <= a and last[0] >= b:  # l'export couvre toute la demande : inutile de lire l'historique HA
                return self.json(csv)
        if not pw:
            return self.json(csv) if csv else self.json({"error": "aucune entité de puissance"}, 404)
        end = min(float(q.get("end", now.timestamp() * 1000)), now.timestamp() * 1000)
        start = max(float(q.get("start", end - 10 * 86400e3)), end - 60 * 86400e3)  # recorder : fenêtre limitée
        start_dt, end_dt = datetime.fromtimestamp(start / 1000, timezone.utc), datetime.fromtimestamp(end / 1000, timezone.utc)

        def load():
            data = get_significant_states(self.hass, start_dt, end_dt, pw, None, True, False, True, True)
            series = {}
            for e in pw:
                pts = []
                for x in data.get(e, []):
                    st, ts = (x.state, x.last_updated) if hasattr(x, "state") else (x.get("state"), x.get("last_updated") or x.get("last_changed"))
                    if isinstance(ts, str):
                        ts = datetime.fromisoformat(ts)
                    elif isinstance(ts, (int, float)):
                        ts = datetime.fromtimestamp(ts, timezone.utc)
                    try:
                        v = float(st)
                        v = v if v == v and abs(v) != float("inf") else None
                    except (TypeError, ValueError):
                        v = None
                    pts.append([int(ts.timestamp() * 1000), v])
                series[e] = sorted(pts, key=lambda p: p[0])
            return series

        try:
            series = await get_instance(self.hass).async_add_executor_job(load)
        except Exception:  # l'export reste utilisable si l'historique HA échoue
            if not csv:
                raise
            _LOGGER.warning("Historique du capteur illisible", exc_info=True)
            return self.json(csv)
        s0 = -(-int(start) // step) * step
        rec = await self.hass.async_add_executor_job(bin_power, series, s0, int(end), step)
        if csv:  # l'historique HA complète ce que l'export ne couvre pas (aujourd'hui notamment)
            seen = {r["t"] for r in csv["rows"]}
            rec["rows"] = sorted(csv["rows"] + [r for r in rec["rows"] if r["t"] not in seen], key=lambda r: r["t"])
        return self.json(rec)


def register_views(hass: HomeAssistant, entry) -> None:
    for v in (ConfigView, WeatherView, PowerView, PowerFineView, PowerNowView, ImportStatusView, CalibrationView, TerrainView):
        hass.http.register_view(v(hass, entry))
