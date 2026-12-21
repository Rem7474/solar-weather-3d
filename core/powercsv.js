// Import d'un export APsystems : « date;heure;datetime;energie_kWh », heure locale (Europe/Paris) de début d'heure,
// virgule décimale. L'énergie d'une heure en kWh vaut la puissance moyenne en kW de cette heure : p_w = kWh × 1000.

// Heure légale France (Europe/Paris) → UTC, sans dépendance.
function parisOffsetMin(utcMs) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    .formatToParts(new Date(utcMs)).reduce((o, x) => (o[x.type] = +x.value, o), {});
  return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(utcMs / 60000) * 60000) / 60000;
}
function localToUtc(y, mo, d, h) {
  const guess = Date.UTC(y, mo - 1, d, h);
  let off = parisOffsetMin(guess - 3600e3);
  off = parisOffsetMin(guess - off * 60000);
  return guess - off * 60000;
}

const clean = s => s.replace(/^﻿/, '').trim();

/** Détecte le format d'export (en-tête avec energie_kWh). */
export const isEnergyCsv = text => /energie[_ ]?kwh/i.test(clean(text).split(/\r?\n/, 1)[0] || '');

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
