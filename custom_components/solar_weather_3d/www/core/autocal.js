// Auto-calibration : déduit le facteur de puissance et les obstacles (secteurs d'horizon) des mesures.
// Principe : sur les heures de ciel clair non écrêtées, rapport mesuré / modèle sans masque. Le facteur `scale` est un
// percentile haut de ce rapport ; une heure bien en dessous (≈ faisceau direct masqué) impose horizon ≥ élévation du soleil,
// une heure normale impose horizon ≤ élévation. Les bornes par secteur de 5° donnent des obstacles.
import { clearSky, sunPosition, RAD } from './solar.js';
import { hourPower } from './project.js';

const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

/**
 * install : { lat, lon, arrays, inverterW, horizonFn? (horizon de base : relief + BD TOPO) }
 * measured : [{t, p_w}] (début d'heure UTC, puissance totale) ; weather : contrat météo.
 * Retourne { scale, obstacles, hours, shaded, bins } ; obstacles = secteurs dont l'horizon estimé dépasse la base de > 1,5°.
 */
export function autoCalibrate({ install, measured, weather, binDeg = 5, minClear = 0.8, minEl = 4, shadedBelow = 0.6, freeAbove = 0.85, minDays = 2, cloudyDay = 0.8 }) {
  const by = new Map(weather.map(w => [w.t, w])), noHz = { ...install, horizonFn: null, scale: 1 };
  const base = install.horizonFn || (() => 0), cap = install.inverterW || Infinity;
  const obs = [];
  for (const m of measured) {
    const w = by.get(m.t); if (!w || !(w.ghi > 0)) continue;
    const sp = sunPosition(m.t + 1800e3, install.lat, install.lon);
    if (sp.el < minEl * RAD) continue;
    const cs = clearSky(sp.el);
    if (w.ghi / cs.ghi < minClear || (w.dni != null && w.dni / Math.max(cs.dni, 1) < 0.7)) continue; // il faut un faisceau direct net
    const model = hourPower(noHz, w).p_dc_w;
    if (model < 15 || m.p_w >= 0.95 * cap) continue; // écrêtage : rapport inexploitable
    obs.push({ r: m.p_w / model, el: sp.el / RAD, az: sp.az / RAD, day: Math.floor((m.t + 1800e3) / 864e5) });
  }
  if (obs.length < 6) return { scale: 1, obstacles: [], hours: obs.length, shaded: 0, bins: [], reason: 'pas assez d\'heures de ciel clair' };
  // facteur : percentile haut du rapport sur les heures de pleine journée (soleil haut, hors obstacles probables)
  const scaleOf = list => { const core = list.filter(o => o.el >= 12).map(o => o.r); return Math.max(0.5, Math.min(2, pct(core.length >= 4 ? core : list.map(o => o.r), 0.75))); };
  let scale = scaleOf(obs), days = [...new Set(obs.map(o => o.day))];
  // journées en réalité nuageuses (nuages locaux absents de la météo) : même le meilleur rapport reste bas → ignorées,
  // sinon elles passeraient pour des ombres
  const bestOf = new Map(days.map(d => [d, Math.max(...obs.filter(o => o.day === d && o.el >= 8).map(o => o.r), 0)]));
  const kept = obs.filter(o => bestOf.get(o.day) >= cloudyDay * scale);
  if (kept.length >= 6) { obs.length = 0; obs.push(...kept); scale = scaleOf(obs); }
  const nb = Math.ceil(360 / binDeg), L = new Array(nb).fill(null), U = new Array(nb).fill(null);
  const seen = Array.from({ length: nb }, () => new Set());
  let shaded = 0;
  for (const o of obs) {
    const f = o.r / scale, b = Math.floor(o.az / binDeg) % nb;
    if (f < shadedBelow) { L[b] = Math.max(L[b] ?? 0, o.el); seen[b].add(o.day); shaded++; }
  }
  // une ombre fixe se répète d'un jour à l'autre : un secteur vu sur un seul jour est écarté (nuage passager)
  for (let b = 0; b < nb; b++) if (seen[b].size < minDays) L[b] = null;
  for (const o of obs) {
    const f = o.r / scale, b = Math.floor(o.az / binDeg) % nb;
    if (f >= freeAbove && (L[b] == null || o.el > L[b])) U[b] = Math.min(U[b] ?? 90, o.el);
  }
  const bins = [];
  for (let b = 0; b < nb; b++) {
    if (L[b] == null) continue;
    // borne haute absente ou intervalle large (> 8°) : estimation prudente, juste au-dessus du soleil masqué ; sinon milieu
    const est = U[b] != null && U[b] - L[b] <= 8 ? (L[b] + U[b]) / 2 : L[b] + 1;
    const bs = base((b + 0.5) * binDeg * RAD) / RAD;
    if (est > bs + 1.5) bins.push({ az: (b + 0.5) * binDeg, el: +est.toFixed(1), lo: +L[b].toFixed(1), hi: U[b] == null ? null : +U[b].toFixed(1) });
  }
  // fusion des secteurs contigus de hauteur voisine (±3°)
  const obstacles = [];
  for (const b of bins) {
    const last = obstacles.at(-1);
    if (last && b.az - binDeg / 2 <= last.az_to + 0.01 && Math.abs(b.el - last.el) <= 3) { last.az_to = b.az + binDeg / 2; last.el = +Math.max(last.el, b.el).toFixed(1); }
    else obstacles.push({ az_from: b.az - binDeg / 2, az_to: b.az + binDeg / 2, el: b.el, label: 'auto' });
  }
  return { scale: +scale.toFixed(3), obstacles, hours: obs.length, shaded, bins };
}
