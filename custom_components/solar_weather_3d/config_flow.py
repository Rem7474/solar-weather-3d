"""Configuration par l'interface : entités de puissance/température, lieu, pans, onduleur."""
from __future__ import annotations

import voluptuous as vol

from homeassistant import config_entries
from homeassistant.core import callback
from homeassistant.helpers import selector

from .const import (CONF_ARRAYS, CONF_INVERTER_W, CONF_LAT, CONF_LON, CONF_POWER_ENTITIES, CONF_TEMP_ENTITIES, DOMAIN)


def _schema(hass, d: dict) -> vol.Schema:
    sensor = lambda dc: selector.EntitySelector(selector.EntitySelectorConfig(domain="sensor", device_class=dc, multiple=True))
    return vol.Schema({
        vol.Optional(CONF_POWER_ENTITIES, default=d.get(CONF_POWER_ENTITIES, [])): sensor("power"),
        vol.Optional(CONF_TEMP_ENTITIES, default=d.get(CONF_TEMP_ENTITIES, [])): sensor("temperature"),
        vol.Required(CONF_LAT, default=d.get(CONF_LAT, hass.config.latitude)): selector.NumberSelector(
            selector.NumberSelectorConfig(min=-90, max=90, step="any", mode="box")),
        vol.Required(CONF_LON, default=d.get(CONF_LON, hass.config.longitude)): selector.NumberSelector(
            selector.NumberSelectorConfig(min=-180, max=180, step="any", mode="box")),
        vol.Required("kwc", default=d.get("kwc", 3.0)): selector.NumberSelector(
            selector.NumberSelectorConfig(min=0.1, max=100, step=0.1, unit_of_measurement="kWc", mode="box")),
        vol.Required("tilt", default=d.get("tilt", 30)): selector.NumberSelector(
            selector.NumberSelectorConfig(min=0, max=90, step=1, unit_of_measurement="°", mode="box")),
        vol.Required("az", default=d.get("az", 180)): selector.NumberSelector(
            selector.NumberSelectorConfig(min=0, max=360, step=1, unit_of_measurement="°", mode="box")),
        vol.Optional(CONF_INVERTER_W, default=d.get(CONF_INVERTER_W, 0)): selector.NumberSelector(
            selector.NumberSelectorConfig(min=0, max=100000, step=10, unit_of_measurement="W", mode="box")),
    })


def _normalize(user: dict) -> dict:
    out = {k: v for k, v in user.items() if k not in ("kwc", "tilt", "az")}
    out[CONF_ARRAYS] = [{"kwc": float(user["kwc"]), "tilt": float(user["tilt"]), "az": float(user["az"])}]
    return out


def _flat(data: dict) -> dict:
    d = dict(data)
    if data.get(CONF_ARRAYS):
        a = data[CONF_ARRAYS][0]
        d.update(kwc=a["kwc"], tilt=a["tilt"], az=a["az"])
    return d


class SolarWeather3DConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input=None):
        if self._async_current_entries():
            return self.async_abort(reason="single_instance_allowed")
        if user_input is not None:
            return self.async_create_entry(title="Météo solaire 3D", data=_normalize(user_input))
        return self.async_show_form(step_id="user", data_schema=_schema(self.hass, {}))

    @staticmethod
    @callback
    def async_get_options_flow(entry):
        return OptionsFlow(entry)


class OptionsFlow(config_entries.OptionsFlow):
    def __init__(self, entry) -> None:
        self._entry = entry

    async def async_step_init(self, user_input=None):
        if user_input is not None:
            self.hass.config_entries.async_update_entry(self._entry, data=_normalize(user_input))
            return self.async_create_entry(title="", data={})
        return self.async_show_form(step_id="init", data_schema=_schema(self.hass, _flat(self._entry.data)))
