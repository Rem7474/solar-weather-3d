// Séries simulées, bilans énergétiques (mode Projet) et comparaison de configurations.
import { sunPosition, planeOfArray, horizonFactor, cellTemp, arrayPower, dayOfYear } from './solar.js';

const HALF_HOUR = 1800e3;

/** Puissance moyenne de l'heure démarrant à wx.t (évaluée à mi-heure). install = {lat, lon, arrays, inverterW?, eff?, horizonFn?, tInverterFn?} */
export function hourPower(install, wx, { shadeOverride } = {}) {
  const sp = sunPosition(wx.t + HALF_HOUR, install.lat, install.lon);
  const shade = shadeOverride ?? horizonFactor(sp, install.horizonFn);
  const albedo = wx.snow > 0 ? 0.6 : 0.2;
  let dc = 0;
  for (const a of install.arrays) {
    const poa = planeOfArray(wx, sp, a.tilt, a.az, { albedo, shade });
    dc += arrayPower(poa, a.kwc, cellTemp(wx.temp ?? 10, poa), install.eff);
  }
  dc *= install.scale ?? 1; // facteur de calibration (puissance crête réelle, rendement)
  return { p_w: install.inverterW ? Math.min(dc, install.inverterW) : dc, p_dc_w: dc, shade, el: sp.el };
}

export const simulateSeries = (install, weather) => weather.map(w => ({ t: w.t, ...hourPower(install, w) }));

/** Bilan : kWh par mois (clé 'YYYY-MM'), total, et jour type (moyenne par heure UTC sur la série). */
export function energySummary(series) {
  const monthly = {}, byHour = Array.from({ length: 24 }, () => ({ s: 0, n: 0 }));
  let total = 0;
  for (const r of series) {
    const d = new Date(r.t), k = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const kwh = r.p_w / 1000; // pas horaire
    monthly[k] = (monthly[k] || 0) + kwh; total += kwh;
    const b = byHour[d.getUTCHours()]; b.s += r.p_w; b.n++;
  }
  return { monthly, total_kwh: total, typical_day_w: byHour.map(b => (b.n ? b.s / b.n : 0)) };
}

/** Comparaison côte à côte de plusieurs configurations sur la même météo. */
export function compareConfigs(configs, weather) {
  return configs.map(c => ({ name: c.name, ...energySummary(simulateSeries(c.install, weather)) }));
}

export { dayOfYear };
