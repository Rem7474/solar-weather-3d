import { binPower } from './powerbins.js';

// Import d'un export APsystems : « date;heure;datetime;energie_kWh », heure locale (Europe/Paris) de début d'heure,
// virgule décimale. L'énergie d'une heure en kWh vaut la puissance moyenne en kW de cette heure : p_w = kWh × 1000.

// Heure légale France (Europe/Paris) → UTC, sans dépendance.
function parisOffsetMin(utcMs) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    .formatToParts(new Date(utcMs)).reduce((o, x) => (o[x.type] = +x.value, o), {});
  return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(utcMs / 60000) * 60000) / 60000;
}
function localToUtc(y, mo, d, h, mi = 0, sec = 0) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, sec);
  let off = parisOffsetMin(guess - 3600e3);
  off = parisOffsetMin(guess - off * 60000);
  return guess - off * 60000;
}

const clean = s => s.replace(/^﻿/, '').trim();

/** Détecte le format d'export (en-tête avec energie_kWh). */
export const isEnergyCsv = text => { const h = clean(text).split(/\r?\n/, 1)[0] || ''; return /energie[_ ]?kwh/i.test(h) && !/puissance/i.test(h); };

/** → [{t, p_w}] (t = début d'heure UTC, ms), trié ; lignes illisibles ignorées. */
export function parseEnergyCsv(text) {
  const [head, ...lines] = clean(text).split(/\r?\n/), sep = head.includes(';') ? ';' : ',';
  const cols = head.split(sep).map(c => c.trim().toLowerCase()), ie = cols.findIndex(c => /^energie/.test(c)), id = cols.indexOf('datetime');
  if (ie < 0) return [];
  const by = new Map();
  for (const l of lines) {
    const c = l.split(sep); if (c.length <= ie) continue;
    const kwh = parseFloat(String(c[ie]).replace(',', '.'));
    let y, mo, d, h;
    const m = id >= 0 && /(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2})/.exec(c[id] || '');
    if (m) [y, mo, d, h] = [+m[1], +m[2], +m[3], +m[4]];
    else { const dm = /(\d{4})-(\d{2})-(\d{2})/.exec(c[0] || ''); if (!dm) continue; [y, mo, d, h] = [+dm[1], +dm[2], +dm[3], +c[1]]; }
    if (!isFinite(kwh) || !isFinite(h)) continue;
    const t = localToUtc(y, mo, d, h);
    by.set(t, { t, p_w: Math.round(kwh * 1e6) / 1000 });
  }
  return [...by.values()].sort((a, b) => a.t - b.t);
}

/**
 * Recale l'heure d'un export sur une référence UTC fiable (statistiques HA) : pour chaque mois, décalage entier d'heures
 * (−3…+3) qui minimise l'écart moyen. Appliqué seulement s'il est net (≥ 12 h de recouvrement non nulles, écart divisé par 2
 * au moins) ; sinon 0. Retourne { rows, shifts: {'AAAA-MM': heures} } (seuls les mois décalés).
 */
export function alignToReference(rows, ref, { maxShift = 3 } = {}) {
  const r = new Map(ref.map(x => [x.t, x.p_w])), months = new Map();
  for (const x of rows) { const m = new Date(x.t).toISOString().slice(0, 7); (months.get(m) ?? months.set(m, []).get(m)).push(x); }
  const shifts = {}, out = [];
  for (const [m, list] of months) {
    const mp = new Map(list.map(x => [x.t, x.p_w]));
    const err = k => { let e = 0, n = 0; for (const [t, p] of r) { if (new Date(t).toISOString().slice(0, 7) !== m) continue; const c = mp.get(t + k * 3600e3); if (c == null || (c < 5 && p < 5)) continue; e += Math.abs(c - p); n++; } return { e: n ? e / n : Infinity, n }; };
    const base = err(0); let best = 0, be = base.e, bn = base.n;
    for (let k = -maxShift; k <= maxShift; k++) { if (!k) continue; const x = err(k); if (x.e < be) { best = k; be = x.e; bn = x.n; } }
    const shift = best && bn >= 12 && be <= 0.5 * base.e ? best : 0;
    if (shift) shifts[m] = shift;
    for (const x of list) out.push(shift ? { ...x, t: x.t - shift * 3600e3 } : x); // valeur lue à t+k ⇒ décalage inverse
  }
  return { rows: out.sort((a, b) => a.t - b.t), shifts };
}

// --- Export à 5 min : « datetime;puissance_W;energie_kWh » (heure locale Europe/Paris, un point par mise à jour) ---

export const isPowerCsv = text => /puissance_w/i.test(clean(text).split(/\r?\n/, 1)[0] || '') && /datetime/i.test(clean(text).split(/\r?\n/, 1)[0] || '');

/** → points [[t_ms UTC, W]] triés (doublons : le dernier gagne). */
export function parsePowerCsv(text) {
  const [head, ...lines] = clean(text).split(/\r?\n/), sep = head.includes(';') ? ';' : ',';
  const cols = head.split(sep).map(c => c.trim().toLowerCase()), id = cols.indexOf('datetime'), ip = cols.findIndex(c => /^puissance/.test(c));
  if (id < 0 || ip < 0) return [];
  const by = new Map();
  for (const l of lines) {
    const c = l.split(sep), m = /(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(c[id] || ''), w = parseFloat(String(c[ip]).replace(',', '.'));
    if (!m || !isFinite(w)) continue;
    by.set(localToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0)), w);
  }
  return [...by].sort((a, b) => a[0] - b[0]);
}

/** Moyennes horaires pondérées par le temps (début d'heure UTC) ; les heures mal couvertes (< 60 %) sont écartées. */
export function hourlyFromPoints(points) {
  if (!points.length) return [];
  const H = 3600e3, start = Math.floor(points[0][0] / H) * H, end = Math.ceil(points.at(-1)[0] / H) * H + H;
  return binPower({ x: points }, { start, end, step: H, minCover: 0.6 }).rows.map(r => ({ t: r.t, p_w: r.p_w }));
}

/** Recalage mensuel (décalages issus de alignToReference) appliqué aux points. */
export function shiftPoints(points, shifts) {
  if (!Object.keys(shifts).length) return points;
  return points.map(([t, v]) => [t - (shifts[new Date(t).toISOString().slice(0, 7)] || 0) * 3600e3, v]);
}

/** Lignes fines à pas régulier (intervalle vérifié) : { rows:[{t, dt, p_w, cover}], intervals, dropped }. */
export function fineFromPoints(points, step = 300e3) {
  if (!points.length) return { rows: [], intervals: {}, dropped: 0 };
  return binPower({ fichier: points }, { start: Math.floor(points[0][0] / step) * step, end: Math.ceil(points.at(-1)[0] / step) * step + step, step });
}
