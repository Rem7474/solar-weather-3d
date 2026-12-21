// Masque d'horizon : relief (grille polaire terrain.json) + obstacles proches (bâtiments, végétation de map.json).
import { RAD } from './solar.js';
import { raiseHorizon } from './obstacles.js';

/** Altitude relative du sol (m) en (e, n) mètres locaux, par recherche dans la grille polaire. */
export function groundAt(terrain, e, n) {
  const r = Math.hypot(e, n);
  if (r < terrain.r0) return 0;
  const i = Math.min(terrain.nr - 1, Math.round(Math.log(r / terrain.r0) / Math.log(terrain.g)));
  let a = Math.atan2(e, n); if (a < 0) a += 2 * Math.PI;
  const j = Math.round(a / (2 * Math.PI) * terrain.na) % terrain.na;
  return terrain.h[i * terrain.na + j] / 10;
}

/** Horizon du relief seul : tableau (na) d'élévations en radians, lissé comme la maquette. */
export function terrainHorizon(terrain, refH = 4.5) {
  const { na, nr, r0, g } = terrain, raw = new Float32Array(na);
  for (let j = 0; j < na; j++) {
    let best = 0;
    for (let i = 0; i < nr; i++) best = Math.max(best, Math.atan2(terrain.h[i * na + j] / 10 - refH, r0 * g ** i));
    raw[j] = best;
  }
  const hz = new Float32Array(na);
  for (let k = 0; k < na; k++) hz[k] = Math.max(raw[(k + na - 1) % na], raw[k], raw[(k + 1) % na]) * 0.6 + raw[k] * 0.4;
  return hz;
}

function* ringPoints(ring, step = 4) {
  for (let i = 0; i < ring.length; i += 2) {
    const x = ring[i], y = ring[i + 1], k = (i + 2) % ring.length, x2 = ring[k], y2 = ring[k + 1];
    const st = Math.min(step, Math.max(0.5, 0.02 * Math.min(Math.hypot(x, y), Math.hypot(x2, y2)))); // ~1° de pas azimutal
    const m = Math.max(1, Math.ceil(Math.hypot(x2 - x, y2 - y) / st));
    for (let s = 0; s < m; s++) yield [x + (x2 - x) * s / m, y + (y2 - y) * s / m];
  }
}

/**
 * Horizon complet sur `n` azimuts (1 par degré par défaut) : max(relief, obstacles).
 * Retourne { deg: Float32Array(n) en radians, fn(azRad) interpolée }.
 * Options : refH (hauteur du plan de panneaux au-dessus du sol), treeH (hauteur des arbres), maxD (portée des obstacles, m).
 */
export function buildHorizon({ terrain, map, n = 360, refH = 4.5, treeH = 12, maxD = 250, minD = 3, obstacles = [] }) {
  const out = new Float32Array(n);
  if (terrain) {
    const th = terrainHorizon(terrain, refH), na = terrain.na;
    for (let k = 0; k < n; k++) {
      const a = k / n * na, j0 = Math.floor(a) % na, f = a - Math.floor(a);
      out[k] = th[j0] * (1 - f) + th[(j0 + 1) % na] * f;
    }
  }
  const add = (e, nn, top) => {
    const d = Math.hypot(e, nn);
    if (d < minD || d > maxD) return;
    let az = Math.atan2(e, nn); if (az < 0) az += 2 * Math.PI;
    const k = Math.round(az / (2 * Math.PI) * n) % n, el = Math.atan2(top - refH, d);
    if (el > out[k]) out[k] = el;
  };
  if (map) {
    const ground = (e, nn) => terrain ? groundAt(terrain, e, nn) : 0;
    for (const [h, ring] of map.bld) for (const [e, nn] of ringPoints(ring)) add(e, nn, ground(e, nn) + h);
    for (const v of map.veg) for (let r = 1; r < v.length; r++) for (const [e, nn] of ringPoints(v[r], 5)) add(e, nn, ground(e, nn) + (v[0] === 5 ? 3 : treeH));
    // un obstacle masque aussi les azimuts voisins : léger élargissement (±1°)
    const w = Float32Array.from(out);
    for (let k = 0; k < n; k++) out[k] = Math.max(w[(k + n - 1) % n], w[k], w[(k + 1) % n]);
  }
  raiseHorizon(out, obstacles);
  const fn = az => {
    const a = ((az % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) / (2 * Math.PI) * n, j = Math.floor(a) % n, f = a - Math.floor(a);
    return out[j] * (1 - f) + out[(j + 1) % n] * f;
  };
  return { deg: out, fn };
}

/** Résumé lisible : élévation max de l'horizon par secteur (°). */
export function horizonSummary(h) {
  const sec = { E: 90, SE: 135, S: 180, SO: 225, O: 270 };
  return Object.fromEntries(Object.entries(sec).map(([k, az]) => [k, +(h.fn(az * RAD) / RAD).toFixed(1)]));
}
