// Ajustement orientation / inclinaison / décalage horaire sur des mesures, avec écrêtage et masque d'ombre.
import { hourPower } from './project.js';

/**
 * measured : [{t, p_w}] (début d'heure UTC) ; weather : contrat météo.
 * grid : { tilts:[...], azs:[...], shifts:[heures] }. Le rendement est ajusté en forme fermée (échelle moyenne) si fitScale.
 * Retourne { best, table } triés par RMSE croissant.
 */
export function fitOrientation({ install, measured, weather, tilts, azs, shifts = [0], fitScale = true, minDaylight = 30 }) {
  const meas = new Map(measured.map(m => [m.t, m.p_w]));
  const rows = [];
  for (const shift of shifts) {
    const meas2 = new Map([...meas].map(([t, p]) => [t + shift * 3600e3, p]));
    for (const tilt of tilts) for (const az of azs) {
      const inst = { ...install, arrays: [{ ...install.arrays[0], tilt, az }] };
      let sxy = 0, sxx = 0; const pairs = [];
      for (const w of weather) {
        const y = meas2.get(w.t); if (y == null) continue;
        const sim = hourPower({ ...inst, inverterW: 0 }, w);
        if (sim.p_dc_w < minDaylight && y < minDaylight) continue;
        pairs.push([sim.p_dc_w, y]);
      }
      if (!pairs.length) continue;
      // écrêtage appliqué après mise à l'échelle : on cherche k minimisant l'écart sur les points non écrêtés
      const cap = install.inverterW || Infinity;
      for (const [x, y] of pairs) if (y < 0.95 * cap) { sxy += x * y; sxx += x * x; }
      const k = fitScale && sxx > 0 ? sxy / sxx : 1;
      let se = 0;
      for (const [x, y] of pairs) { const d = Math.min(k * x, cap) - y; se += d * d; }
      rows.push({ tilt, az, shift, scale: k, rmse: Math.sqrt(se / pairs.length), n: pairs.length });
    }
  }
  rows.sort((a, b) => a.rmse - b.rmse);
  return { best: rows[0], table: rows };
}
