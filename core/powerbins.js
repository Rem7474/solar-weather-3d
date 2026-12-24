// Mesures fines : transforme l'historique brut d'un capteur « puissance instantanée » (un point à chaque mise à jour) en
// moyennes pondérées par le temps sur des pas réguliers, en vérifiant l'intervalle réel entre les mesures.
// Une valeur n'est valable que pendant `hold` après sa date (1,5 × l'intervalle médian du capteur, bornée) : au-delà
// c'est un trou (capteur figé, ECU hors ligne), jamais une valeur répétée. Un pas n'est gardé que s'il est couvert à
// `minCover` par chacun des capteurs en service. Un capteur sans aucune valeur à ±24 h (remplacé, retiré) n'est pas attendu.

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** points : [[t_ms, valeur|null]] triés (null = indisponible). Retourne l'intervalle médian (ms) entre mises à jour. */
export function medianInterval(points) {
  const g = [];
  for (let i = 1; i < points.length; i++) if (points[i][1] != null && points[i - 1][1] != null) g.push(points[i][0] - points[i - 1][0]);
  if (!g.length) return null;
  g.sort((a, b) => a - b);
  return g[Math.floor(g.length / 2)];
}

const AWAY = 24 * 3600e3;
/** Vrai si le capteur a au moins une valeur entre a et b (points triés). */
function inService(times, a, b) {
  let lo = 0, hi = times.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] < a) lo = m + 1; else hi = m; }
  return lo < times.length && times[lo] <= b;
}

/** Intégrale et durée valide de chaque pas pour un capteur. */
function bin1(points, start, end, step) {
  const g = medianInterval(points), hold = clamp(1.5 * (g ?? 300e3), 60e3, 900e3);
  const n = Math.ceil((end - start) / step), sum = new Float64Array(n), cov = new Float64Array(n);
  for (let i = 0; i < points.length; i++) {
    const [t, v] = points[i];
    if (v == null) continue;
    const stop = Math.min(i + 1 < points.length ? points[i + 1][0] : Infinity, t + hold, end);
    for (let a = Math.max(t, start); a < stop;) {
      const b = Math.floor((a - start) / step), e = Math.min(stop, start + (b + 1) * step), d = e - a;
      sum[b] += v * d; cov[b] += d; a = e;
    }
  }
  return { sum, cov, g, times: points.filter(p => p[1] != null).map(p => p[0]) };
}

/**
 * series : { entité: [[t, v|null]] } ; start/end en ms (start aligné sur step). Somme des capteurs.
 * Retourne { rows:[{t, dt, p_w, cover}], intervals:{entité: s médian}, dropped }.
 */
export function binPower(series, { start, end, step = 300e3, minCover = 0.8 }) {
  const ents = Object.keys(series), res = ents.map(e => bin1(series[e], start, end, step));
  const n = Math.ceil((end - start) / step), rows = [];
  let dropped = 0;
  for (let b = 0; b < n; b++) {
    let p = 0, c = 1, any = false;
    const t = start + b * step;
    for (const r of res) { if (!r.cov[b] && !inService(r.times, t - AWAY, t + step + AWAY)) continue; const cv = r.cov[b] / step; c = Math.min(c, cv); if (r.cov[b] > 0) { p += r.sum[b] / r.cov[b]; any = true; } }
    if (!any) continue;
    if (c < minCover) { dropped++; continue; }
    rows.push({ t: start + b * step, dt: step, p_w: +p.toFixed(1), cover: +c.toFixed(2) });
  }
  return { rows, intervals: Object.fromEntries(ents.map((e, i) => [e, res[i].g == null ? null : Math.round(res[i].g / 1000)])), dropped };
}
