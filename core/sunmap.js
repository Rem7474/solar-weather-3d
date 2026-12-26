// Calibration par position du soleil : deux coefficients (rayonnement direct et diffus) et une carte azimut × hauteur qui
// corrige le direct (ombres, orientation réelle). La saison et l'heure sont portées par la position du soleil.
// Forme enregistrée : { kb, kd, cells: { "iaz_iel": facteur } } ; cases de 10° d'azimut sur 5° de hauteur.
import { dcComponents, RAD } from './solar.js';

export const AZ_STEP = 10, EL_STEP = 5;
const NAZ = 360 / AZ_STEP, NEL = 90 / EL_STEP;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** Facteur du direct au point du ciel (degrés), interpolé entre les centres des cases ; case inconnue = 1. */
export function sunFactor(map, azDeg, elDeg) {
  const x = azDeg / AZ_STEP - 0.5, y = clamp(elDeg / EL_STEP - 0.5, 0, NEL - 1);
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const at = (a, e) => map.cells[`${((a % NAZ) + NAZ) % NAZ}_${Math.min(e, NEL - 1)}`] ?? 1;
  return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy;
}

/** Puissance DC corrigée à partir des parts directe et diffuse du modèle (W) ; sp = position du soleil (radians). */
export const applyMap = (map, beam, diffuse, sp) => (map ? map.kb * sunFactor(map, sp.az / RAD, sp.el / RAD) * beam + map.kd * diffuse : beam + diffuse);

export function cleanMap(m) {
  if (!m || typeof m !== 'object') return null;
  const k = v => (Number.isFinite(+v) && v != null ? +clamp(+v, 0.3, 2).toFixed(3) : 1);
  const cells = {};
  for (const [key, v] of Object.entries(m.cells || {}).slice(0, NAZ * NEL))
    if (/^\d{1,2}_\d{1,2}$/.test(key) && Number.isFinite(+v) && v != null) cells[key] = +clamp(+v, 0, 2).toFixed(2);
  return { kb: k(m.kb), kd: k(m.kd), cells };
}

// Ajustement aux moindres carrés, ramené vers 1 quand les données manquent (lambda ≈ quelques heures à 200-300 W).
function learn(samples) {
  let a = 2e6, b = 0, c = 2e6, u = 2e6, v = 2e6;
  for (const s of samples) { a += s.B * s.B; b += s.B * s.D; c += s.D * s.D; u += s.B * s.p; v += s.D * s.p; }
  const det = a * c - b * b;
  const kb = clamp((c * u - b * v) / det, 0.4, 1.8), kd = clamp((a * v - b * u) / det, 0.4, 1.8);
  const acc = new Map();
  for (const s of samples) {
    if (s.B <= 80) continue;
    const key = `${Math.floor(s.az / AZ_STEP) % NAZ}_${Math.floor(s.el / EL_STEP)}`, x = kb * s.B, g = acc.get(key) || { n: 0, xx: 0, xt: 0 };
    g.n++; g.xx += x * x; g.xt += x * (s.p - kd * s.D); acc.set(key, g);
  }
  const lambda = 8 * 300 * 300, cells = {};
  for (const [key, g] of acc) {
    if (g.n < 3) continue;
    const f = +clamp((g.xt + lambda) / (g.xx + lambda), 0, 1.6).toFixed(2);
    if (Math.abs(f - 1) > 0.02) cells[key] = f;
  }
  return { kb: +kb.toFixed(3), kd: +kd.toFixed(3), cells };
}

/**
 * install : { lat, lon, arrays, inverterW?, eff?, horizonFn? } ; measured : [{t, p_w}] horaires ; weather : contrat météo.
 * Retourne { map, hours, monthly:[{month, measured, before, after}], error:{before, after} } (kWh, erreur moyenne par jour),
 * ou { reason } si les données sont insuffisantes. Les valeurs « après » d'une semaine viennent d'une carte apprise sur les autres.
 */
export function fitSunMap({ install, measured, weather, minHours = 100 }) {
  const by = new Map(weather.map(w => [w.t, w])), cap = install.inverterW || Infinity;
  const all = [];
  for (const m of measured) {
    const w = by.get(m.t);
    if (!w || (m.dt && m.dt !== 3600e3)) continue;
    const c = dcComponents(install, { ...w, t: m.t + 1800e3 });
    if (c.sp.el < 3 * RAD || c.beam + c.diffuse < 20) continue;
    all.push({ p: m.p_w, B: c.beam, D: c.diffuse, az: c.sp.az / RAD, el: c.sp.el / RAD, sp: c.sp, t: m.t, day: Math.floor(m.t / 864e5) });
  }
  // journée quasi nulle alors que le modèle produit : panne, coupure ou neige sur les panneaux
  const days = new Map();
  for (const s of all) { const d = days.get(s.day) || [0, 0]; d[0] += s.p; d[1] += s.B + s.D; days.set(s.day, d); }
  const samples = all.filter(s => { const [p, m] = days.get(s.day); return !(m > 500 && p < 0.03 * m); });
  const fit = samples.filter(s => s.p < 0.95 * cap);
  if (fit.length < minHours) return { reason: 'pas assez d’heures de mesures', hours: fit.length };
  const week = s => Math.floor(s.day / 7) % 2;
  const half = [learn(fit.filter(s => week(s) === 1)), learn(fit.filter(s => week(s) === 0))];
  const months = new Map(), perDay = new Map();
  for (const s of samples) {
    const before = Math.min(cap, s.B + s.D), after = Math.min(cap, applyMap(half[week(s)], s.B, s.D, s.sp));
    const key = new Date(s.t).toISOString().slice(0, 7), m = months.get(key) || { month: key, measured: 0, before: 0, after: 0 };
    m.measured += s.p / 1000; m.before += before / 1000; m.after += after / 1000; months.set(key, m);
    const d = perDay.get(s.day) || [0, 0, 0]; d[0] += s.p / 1000; d[1] += before / 1000; d[2] += after / 1000; perDay.set(s.day, d);
  }
  const err = i => +([...perDay.values()].reduce((t, d) => t + Math.abs(d[i] - d[0]), 0) / perDay.size).toFixed(2);
  return { map: learn(fit), hours: fit.length, monthly: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)), error: { before: err(1), after: err(2) } };
}
