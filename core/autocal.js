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
export function autoCalibrate({ install, measured, weather, binDeg = 5, minClear = 0.8, minEl = 4, shadedBelow = 0.6, freeAbove = 0.85, minDays = 2, cloudyDay = 0.8, maxEl = 40 }) {
  const by = new Map(weather.map(w => [w.t, w])), noHz = { ...install, horizonFn: null, scale: 1 };
  const base = install.horizonFn || (() => 0), cap = install.inverterW || Infinity;
  const obs = [];
  for (const m of measured) {
    const dt = m.dt || 3600e3, mid = m.t + dt / 2;      // lignes fines : { t, dt, p_w } ; horaires : dt = 1 h
    const w = by.get(Math.floor(m.t / 3600e3) * 3600e3); if (!w || !(w.ghi > 0)) continue;
    const sp = sunPosition(mid, install.lat, install.lon);
    if (sp.el < minEl * RAD) continue;
    const cs = clearSky(sunPosition(w.t + 1800e3, install.lat, install.lon).el); // météo = moyenne horaire : comparée au ciel clair de l'heure
    if (w.ghi / cs.ghi < minClear || (w.dni != null && w.dni / Math.max(cs.dni, 1) < 0.7)) continue; // il faut un faisceau direct net
    const model = hourPower(noHz, { ...w, t: mid - 1800e3 }).p_dc_w; // soleil à l'instant de la mesure, météo de l'heure
    if (model < 15 || m.p_w >= 0.95 * cap) continue; // écrêtage : rapport inexploitable
    obs.push({ r: m.p_w / model, el: sp.el / RAD, az: sp.az / RAD, day: Math.floor(mid / 864e5), w: dt / 3600e3 });
  }
  if (obs.length < 6) return { scale: 1, obstacles: [], hours: Math.round(obs.reduce((t, o) => t + o.w, 0)), shaded: 0, bins: [], reason: 'pas assez d\'heures de ciel clair' };
  // facteur : percentile haut du rapport sur les heures de pleine journée (soleil haut, hors obstacles probables)
  const scaleOf = list => { const core = list.filter(o => o.el >= 12).map(o => o.r); return Math.max(0.5, Math.min(2, pct(core.length >= 4 ? core : list.map(o => o.r), 0.75))); };
  // journées en réalité couvertes ou hors ligne (nuages locaux absents de la météo, onduleur coupé) : leur meilleur rapport
  // reste bas. La référence est un percentile haut des meilleurs rapports journaliers (insensible à une majorité de mauvais
  // jours) ; les jours très en dessous sont ignorés, sinon ils passeraient pour des ombres.
  const bestOf = new Map();
  for (const o of obs) if (o.el >= 8) bestOf.set(o.day, Math.max(bestOf.get(o.day) ?? 0, o.r));
  const bests = [...bestOf.values()];
  let scale;
  if (bests.length >= 3) {
    const ref = pct(bests, 0.9);
    const kept = obs.filter(o => (bestOf.get(o.day) ?? 0) >= cloudyDay * ref);
    if (kept.length >= 6) { obs.length = 0; obs.push(...kept); }
  }
  scale = scaleOf(obs);
  // une ombre fixe n'éteint qu'une partie de la journée : si la plupart des heures d'un jour sont très en dessous du modèle,
  // c'est un jour couvert, une panne ou un capteur figé, pas un obstacle
  const dayOk = new Map();
  for (const o of obs) { const c = dayOk.get(o.day) ?? { n: 0, bad: 0 }; c.n++; if (o.r / scale < shadedBelow) c.bad++; dayOk.set(o.day, c); }
  const sane = obs.filter(o => { const c = dayOk.get(o.day); return c.n < 3 || c.bad <= 0.5 * c.n; });
  if (sane.length >= 6) { obs.length = 0; obs.push(...sane); scale = scaleOf(obs); }
  const nb = Math.ceil(360 / binDeg), L = new Array(nb).fill(null), U = new Array(nb).fill(null);
  const seen = Array.from({ length: nb }, () => new Set());
  let shaded = 0;
  for (const o of obs) {
    const f = o.r / scale, b = Math.floor(o.az / binDeg) % nb;
    if (f < shadedBelow) { L[b] = Math.max(L[b] ?? 0, o.el); seen[b].add(o.day); shaded += o.w; }
  }
  // une ombre fixe se répète d'un jour à l'autre : un secteur vu sur un seul jour est écarté (nuage passager)
  for (let b = 0; b < nb; b++) if (seen[b].size < minDays) L[b] = null;
  // et il masque systématiquement : sous la hauteur retenue, la plupart des heures du secteur doivent être ombrées
  const tot = new Array(nb).fill(0), sh = new Array(nb).fill(0), fs = Array.from({ length: nb }, () => []);
  for (const o of obs) { const b = Math.floor(o.az / binDeg) % nb; if (L[b] != null && o.el <= L[b] + 0.5) { tot[b]++; if (o.r / scale < shadedBelow) { sh[b]++; fs[b].push([o.r / scale, o.w]); } } }
  for (let b = 0; b < nb; b++) if (L[b] != null && sh[b] < 0.6 * tot[b]) L[b] = null;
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
    if (est > bs + 1.5 && est <= maxEl) bins.push({ az: (b + 0.5) * binDeg, el: +est.toFixed(1), lo: +L[b].toFixed(1), hi: U[b] == null ? null : +U[b].toFixed(1), fs: fs[b], days: seen[b].size });
  }
  // fusion des secteurs contigus de hauteur voisine (±3°)
  // `factor` = part de la production qui subsiste en moyenne (médiane) quand le soleil est derrière l'obstacle ; `hours` = heures observées
  const med = a => { const x = a.map(p => p[0]).sort((p, q) => p - q); return x.length ? x[Math.floor(x.length / 2)] : null; };
  const obstacles = [], acc = [];
  for (const b of bins) {
    const last = obstacles.at(-1);
    if (last && b.az - binDeg / 2 <= last.az_to + 0.01 && Math.abs(b.el - last.el) <= 3) { last.az_to = b.az + binDeg / 2; last.el = +Math.max(last.el, b.el).toFixed(1); acc.at(-1).push(...b.fs); }
    else { obstacles.push({ az_from: b.az - binDeg / 2, az_to: b.az + binDeg / 2, el: b.el, label: 'auto' }); acc.push([...b.fs]); }
  }
  obstacles.forEach((o, i) => { o.factor = +med(acc[i]).toFixed(2); o.hours = Math.round(acc[i].reduce((t, p) => t + p[1], 0)); });
  // plus du tiers d'heures ombrées ou facteur au plancher : les mesures ne correspondent pas au modèle, on ne propose rien
  const hrs = obs.reduce((t, o) => t + o.w, 0);
  if (shaded > 0.35 * hrs || scale <= 0.5) return { scale: 1, obstacles: [], hours: Math.round(obs.reduce((t, o) => t + o.w, 0)), shaded: Math.round(shaded), bins: [], reason: 'mesures incohérentes avec le modèle (les capteurs de puissance couvrent-ils toute la puissance crête configurée ? sinon jours couverts, panne ou capteur figé)' };
  return { scale: +scale.toFixed(3), obstacles, hours: Math.round(hrs), shaded: Math.round(shaded), bins };
}
