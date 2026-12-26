// Obstacles manuels ou calibrés : secteurs d'azimut (compas) avec une hauteur d'horizon.
// Forme enregistrée : { obstacles:[{az_from, az_to, el, label?}], scale, map?, calibrated_at? } (el en degrés ; map : voir sunmap.js).
import { RAD } from './solar.js';
import { cleanMap } from './sunmap.js';

const mod360 = a => ((a % 360) + 360) % 360;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export function cleanObstacles(list) {
  return (Array.isArray(list) ? list : []).map(o => ({
    az_from: mod360(+o.az_from), az_to: mod360(+o.az_to), el: clamp(+o.el, 0, 80),
    ...(o.label ? { label: String(o.label).slice(0, 40) } : {}),
    ...(isFinite(+o.factor) && o.factor != null ? { factor: +clamp(+o.factor, 0, 1.5).toFixed(2) } : {}),
    ...(isFinite(+o.hours) && o.hours != null ? { hours: Math.round(clamp(+o.hours, 0, 9999)) } : {}),
  })).filter(o => isFinite(o.az_from) && isFinite(o.az_to) && isFinite(o.el) && o.el > 0);
}

export function cleanCalibration(c) {
  const s = +c?.scale, map = cleanMap(c?.map);
  return { ...(map ? { map } : {}), obstacles: cleanObstacles(c?.obstacles), scale: isFinite(s) ? clamp(s, 0.3, 3) : 1, ...(c?.calibrated_at ? { calibrated_at: String(c.calibrated_at).slice(0, 40) } : {}) };
}

/** Relève l'horizon `out` (Float32Array, radians, un pas par 360/n degrés) dans les secteurs ; bords adoucis sur `ramp` degrés. */
export function raiseHorizon(out, obstacles, ramp = 2) {
  const n = out.length;
  for (const o of cleanObstacles(obstacles)) {
    const span = Math.max(1, mod360(o.az_to - o.az_from));
    for (let k = 0; k < n; k++) {
      const d = mod360(k * 360 / n - o.az_from);
      const edge = d <= span ? 0 : Math.min(d - span, 360 - d);
      if (edge < ramp) out[k] = Math.max(out[k], o.el * RAD * (1 - edge / ramp));
    }
  }
  return out;
}
