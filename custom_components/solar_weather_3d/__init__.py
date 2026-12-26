"""Météo solaire 3D : panneau 3D, météo réelle Open-Meteo et production lue dans le recorder."""
from __future__ import annotations

import os

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from .api import register_views
from .assets import build_id
from .const import API_URL, DOMAIN, PANEL_URL, STATIC_URL

PLATFORMS: list[str] = []


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    here = os.path.dirname(__file__)
    data = hass.data.setdefault(DOMAIN, {})
    data[entry.entry_id] = entry
    if not data.get("_http_registered"):  # routes HTTP : une seule fois par démarrage de HA (pas à chaque rechargement)
        www = os.path.join(here, "www")
        # tout est relatif dans l'interface : versionner le dossier versionne aussi les modules qu'elle charge
        data["_static"] = f"{STATIC_URL}/{await hass.async_add_executor_job(build_id, www)}"
        await hass.http.async_register_static_paths([StaticPathConfig(data["_static"], www, cache_headers=False)])
        register_views(hass, entry)
        data["_http_registered"] = True
    await panel_custom.async_register_panel(
        hass,
        webcomponent_name="solar-weather-3d-panel",
        frontend_url_path=PANEL_URL,
        sidebar_title="Météo solaire",
        sidebar_icon="mdi:solar-power-variant",
        module_url=f"{data['_static']}/panel.js",
        embed_iframe=False,
        require_admin=False,
        config={"api": API_URL, "static": data["_static"]},
    )
    entry.async_on_unload(entry.add_update_listener(_reload))
    return True


async def _reload(hass: HomeAssistant, entry: ConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    frontend.async_remove_panel(hass, PANEL_URL)
    hass.data[DOMAIN].pop(entry.entry_id, None)
    return True
