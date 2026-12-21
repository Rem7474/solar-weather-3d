"""Vues HTTP (authentifiées par HA) : config, relief, plan, météo, puissance mesurée (statistiques à long terme)."""
from __future__ import annotations

import asyncio
import json
import os
from datetime import datetime, timezone

from aiohttp import web

from homeassistant.components.http import HomeAssistantView
from homeassistant.components.recorder import get_instance
from homeassistant.components.recorder.statistics import statistics_during_period
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.storage import Store

from . import terrain_gen
from .calib import clean_calibration
from .const import API_URL, DOMAIN, CONF_ARRAYS, CONF_INVERTER_W, CONF_LAT, CONF_LON, CONF_POWER_ENTITIES, CONF_TEMP_ENTITIES
from .weather import RateLimited, get_weather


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
                          "inverterW": float(d.get(CONF_INVERTER_W) or 0) or None, "defaultMode": "reel",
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
        if not os.path.exists(path) or not os.path.exists(os.path.join(self.dir, "meta.json")) or self._stale(lat, lon):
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
        if not pw:
            return self.json({"error": "aucune entité de puissance"}, 404)
        q = request.query
        start = datetime.fromtimestamp(float(q["start"]) / 1000, timezone.utc)
        end = datetime.fromtimestamp(float(q["end"]) / 1000 + 86400, timezone.utc)
        stats = await get_instance(self.hass).async_add_executor_job(
            statistics_during_period, self.hass, start, end, set(pw + tp), "hour", None, {"mean"})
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
        return self.json(sorted(by.values(), key=lambda o: o["t"]))


def register_views(hass: HomeAssistant, entry) -> None:
    for v in (ConfigView, WeatherView, PowerView, CalibrationView, TerrainView):
        hass.http.register_view(v(hass, entry))
