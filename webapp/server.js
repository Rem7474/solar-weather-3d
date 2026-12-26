// Web app : sert l'interface (app/ + core/) et l'API de données, sans dépendance npm.
// Variables : PORT, DATA_DIR, DEFAULT_LAT, DEFAULT_LON, ARRAYS (JSON), INVERTER_W, POWER_CSV, HA_URL, HA_TOKEN, HA_POWER_ENTITIES, HA_TEMP_ENTITIES
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { getWeather, RateLimited } from '../core/weather.js';
import { cleanCalibration } from '../core/obstacles.js';
import { binPower } from '../core/powerbins.js';
import { alignToReference, fineFromPoints, hourlyFromPoints, isEnergyCsv, isPowerCsv, parseEnergyCsv, parsePowerCsv, shiftPoints } from '../core/powercsv.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const DATA = env.DATA_DIR || path.join(ROOT, 'data-cache');
const DEF = { lat: +(env.DEFAULT_LAT || 45.8992), lon: +(env.DEFAULT_LON || 6.1294) };
const ARRAYS = env.ARRAYS ? JSON.parse(env.ARRAYS) : [{ kwc: 3, tilt: 30, az: 180 }];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml' };
fs.mkdirSync(DATA, { recursive: true });

const key = (lat, lon) => `${lat.toFixed(4)}_${lon.toFixed(4)}`;
const send = (res, code, body, type = 'application/json', cache = 'no-store') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': cache }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };

// --- relief / plan : génération par terrain/generate.py, une tâche par lieu ---
const jobs = new Map();
// un relief mis en cache avec une portée plus courte est régénéré (voir NR dans terrain/generate.py)
function terrainCurrent(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).nr >= 121; } catch { return false; }
}
function ensureTerrain(lat, lon) {
  const dir = path.join(DATA, key(lat, lon));
  if (terrainCurrent(path.join(dir, 'terrain.json')) && fs.existsSync(path.join(dir, 'map.json'))) return { dir, ready: true };
  if (!jobs.has(dir)) {
    const p = spawn(env.PYTHON || 'python3', ['-I', path.join(ROOT, 'terrain', 'generate.py'), '--lat', String(lat), '--lon', String(lon), '--out', dir], { stdio: 'inherit' });
    jobs.set(dir, { p, error: null });
    p.on('exit', c => { if (c === 0) jobs.delete(dir); else jobs.get(dir).error = `code ${c}`; });
  }
  const j = jobs.get(dir);
  if (j.error) { jobs.delete(dir); throw new Error('génération du relief échouée (' + j.error + ')'); }
  return { dir, ready: false };
}

// --- cache météo sur disque ---
const wxCache = {
  get: k => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'wx_' + k.replace(/[^\w.-]/g, '_') + '.json'))); } catch { return undefined; } },
  set: (k, v) => fs.writeFileSync(path.join(DATA, 'wx_' + k.replace(/[^\w.-]/g, '_') + '.json'), JSON.stringify(v)),
};

// --- puissance mesurée : CSV (t UTC ISO ou ms, colonne P en W) ou Home Assistant (WebSocket, statistiques horaires) ---
// Lit les fichiers (cache par date de modification) : lignes horaires + points bruts à 5 min si le fichier en contient.
const csvCache = new Map(), csvMerged = new Map();
function csvLoad(spec) {
  const files = spec.split(',').map(x => x.trim()).filter(Boolean).flatMap(f => fs.existsSync(f) && fs.statSync(f).isDirectory() ? fs.readdirSync(f).filter(n => /\.csv$/i.test(n)).sort().map(n => path.join(f, n)) : [f]);
  const sig = files.map(f => `${f}:${fs.statSync(f).mtimeMs}`).join('|'), done = csvMerged.get(spec);
  if (done?.sig === sig) return done.out;
  const by = new Map(), pts = new Map();
  for (const file of files) {
    const mt = fs.statSync(file).mtimeMs; let c = csvCache.get(file);
    if (!c || c.mt !== mt) {
      const text = fs.readFileSync(file, 'utf8'); c = { mt, rows: [], points: [] };
      if (isPowerCsv(text)) { c.points = parsePowerCsv(text); c.rows = hourlyFromPoints(c.points); } // datetime;puissance_W;energie_kWh (5 min)
      else if (isEnergyCsv(text)) c.rows = parseEnergyCsv(text); // date;heure;datetime;energie_kWh (horaire)
      else { // t UTC (ISO ou ms), colonnes P (W) et temp_c optionnelle
        const [head, ...lines] = text.trim().split(/\r?\n/), cols = head.split(','), pi = cols.indexOf('P'), tt = cols.indexOf('temp_c');
        c.rows = lines.map(l => { const q = l.split(','), t = /^\d+$/.test(q[0]) ? +q[0] : Date.parse(q[0].includes('T') || q[0].endsWith('Z') ? q[0] : q[0].replace(' ', 'T') + 'Z'); return { t, p_w: +q[pi], temp_c: tt >= 0 && q[tt] !== '' ? +q[tt] : undefined }; });
      }
      csvCache.set(file, c);
    }
    for (const r of c.rows) by.set(r.t, r);
    for (const pt of c.points) pts.set(pt[0], pt);
  }
  const out = { rows: [...by.values()].sort((a, b) => a.t - b.t), points: [...pts.values()].sort((a, b) => a[0] - b[0]) };
  csvMerged.set(spec, { sig, out });
  return out;
}
const csvPower = spec => csvLoad(spec).rows;
// Recalage horaire mensuel (heure du fichier sans fuseau) sur les statistiques HA ; mémorisé pour les lignes fines
let csvShifts = {};
function haStats(start, end) {
  const url = env.HA_URL.replace(/^http/, 'ws').replace(/\/$/, '') + '/api/websocket';
  const pw = (env.HA_POWER_ENTITIES || '').split(',').filter(Boolean), tp = (env.HA_TEMP_ENTITIES || '').split(',').filter(Boolean);
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url); let id = 1;
    const to = setTimeout(() => { ws.close(); reject(new Error('HA: délai dépassé')); }, 60000);
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: env.HA_TOKEN }));
      else if (m.type === 'auth_ok') ws.send(JSON.stringify({ id: id, type: 'recorder/statistics_during_period', start_time: new Date(start).toISOString(), end_time: new Date(end + 864e5).toISOString(), statistic_ids: [...pw, ...tp], period: 'hour', types: ['mean'] }));
      else if (m.type === 'auth_invalid') { clearTimeout(to); reject(new Error('HA: jeton refusé')); }
      else if (m.type === 'result') { clearTimeout(to); ws.close(); m.success ? resolve(m.result) : reject(new Error(m.error?.message)); }
    };
    ws.onerror = () => { clearTimeout(to); reject(new Error('HA: connexion impossible')); };
  }).then(res => {
    const by = new Map();
    for (const e of pw) for (const r of res[e] || []) { const o = by.get(r.start) || { t: r.start, p_w: 0 }; o.p_w += r.mean || 0; by.set(r.start, o); }
    for (const e of tp) { const rows = res[e] || []; for (const r of rows) { const o = by.get(r.start); if (o && r.mean != null) o.temp_c = Math.max(o.temp_c ?? -99, r.mean); } }
    return [...by.values()].sort((a, b) => a.t - b.t);
  });
}
// historique brut (un point par mise à jour du capteur) → pas réguliers ; limité par la rétention du recorder (purge_keep_days)
function haFine(start, end, step) {
  const url = env.HA_URL.replace(/^http/, 'ws').replace(/\/$/, '') + '/api/websocket';
  const pw = (env.HA_POWER_ENTITIES || '').split(',').filter(Boolean);
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const to = setTimeout(() => { ws.close(); reject(new Error('HA: délai dépassé')); }, 120000);
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: env.HA_TOKEN }));
      else if (m.type === 'auth_ok') ws.send(JSON.stringify({ id: 1, type: 'history/history_during_period', start_time: new Date(start).toISOString(), end_time: new Date(end).toISOString(), entity_ids: pw, include_start_time_state: true, significant_changes_only: false, minimal_response: true, no_attributes: true }));
      else if (m.type === 'auth_invalid') { clearTimeout(to); reject(new Error('HA: jeton refusé')); }
      else if (m.type === 'result') { clearTimeout(to); ws.close(); m.success ? resolve(m.result) : reject(new Error(m.error?.message)); }
    };
    ws.onerror = () => { clearTimeout(to); reject(new Error('HA: connexion impossible')); };
  }).then(res => {
    const series = {};
    for (const e of pw) series[e] = (res[e] || []).map(x => { const t = (x.lu ?? x.last_updated ?? x.lc ?? x.last_changed); const v = parseFloat(x.s ?? x.state); return [typeof t === 'string' ? Date.parse(t) : t * 1000, Number.isFinite(v) ? v : null]; }).sort((a, b) => a[0] - b[0]);
    return binPower(series, { start: Math.ceil(start / step) * step, end, step });
  });
}
// pas fins de tout l'export, calculés une fois par fichier lu, recalage et pas
const fineMemo = new Map();
function fineCached(points, shifts, step) {
  const key = JSON.stringify([shifts, step]);
  let hit = fineMemo.get(key);
  if (hit?.points !== points) fineMemo.set(key, (hit = { points, f: fineFromPoints(shiftPoints(points, shifts), step) }));
  return hit.f;
}
async function powerFine(start, end, step) {
  let csv = null;
  if (env.POWER_CSV) { // points bruts du fichier (5 min) : couvrent toute l'année, intervalle vérifié
    const { points } = csvLoad(env.POWER_CSV);
    if (points.length) {
      const f = fineCached(points, csvShifts, step);
      csv = { ...f, rows: f.rows.filter(r => r.t >= start && r.t < end) };
      const [first, last] = shiftPoints([points[0], points[points.length - 1]], csvShifts);
      if (first[0] <= start && last[0] >= end) return csv; // l'export couvre toute la demande
    }
  }
  if (!(env.HA_URL && env.HA_TOKEN)) return csv;
  const rec = await haFine(Math.max(start, Date.now() - 60 * 864e5), Math.min(end, Date.now()), step); // recorder : fenêtre limitée
  if (!csv || !rec) return csv || rec;
  // l'historique HA complète ce que l'export ne couvre pas (aujourd'hui notamment)
  const seen = new Set(csv.rows.map(r => r.t));
  return { ...rec, rows: [...csv.rows, ...rec.rows.filter(r => !seen.has(r.t))].sort((a, b) => a.t - b.t) };
}
// puissance instantanée actuelle (états courants des capteurs, API REST de HA)
async function powerNow() {
  if (!(env.HA_URL && env.HA_TOKEN)) return null;
  const pw = (env.HA_POWER_ENTITIES || '').split(',').filter(Boolean), base = env.HA_URL.replace(/\/$/, '');
  const got = await Promise.all(pw.map(e => fetch(`${base}/api/states/${encodeURIComponent(e)}`, { headers: { Authorization: 'Bearer ' + env.HA_TOKEN }, signal: AbortSignal.timeout(10000) }).then(r => r.ok ? r.json() : null).catch(() => null)));
  let total = 0, n = 0, last = 0;
  for (const g of got) { const v = parseFloat(g?.state); if (!Number.isFinite(v)) continue; total += v; n++; last = Math.max(last, Date.parse(g.last_updated) || 0); }
  return n ? { t: Date.now(), p_w: Math.round(total * 10) / 10, n, of: pw.length, age_s: Math.round((Date.now() - last) / 1000) } : null;
}
async function power(start, end) {
  let rows;
  if (env.HA_URL && env.HA_TOKEN) {
    rows = await haStats(start, end);
    if (env.POWER_CSV) { // export APsystems prioritaire, heure recalée sur les statistiques HA (UTC)
      const al = alignToReference(csvPower(env.POWER_CSV), rows);
      csvShifts = al.shifts;
      if (Object.keys(al.shifts).length) console.log('Export APsystems : heure recalée', al.shifts);
      const by = new Map(rows.map(r => [r.t, r]));
      for (const r of al.rows) by.set(r.t, { ...by.get(r.t), ...r, src: 'csv' });
      rows = [...by.values()].sort((a, b) => a.t - b.t);
    }
  } else if (env.POWER_CSV) rows = csvPower(env.POWER_CSV).map(r => ({ ...r, src: 'csv' }));
  else return null;
  return rows.filter(r => r.t >= start && r.t <= end + 864e5);
}

const clampStep = v => Math.min(900, Math.max(60, Math.round(v / 60) * 60));
const num = (v, d) => (v == null || v === '' || isNaN(+v) ? d : +v);

export const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname.startsWith('/api/')) {
      const ep = u.pathname.slice(5), q = u.searchParams;
      const lat = num(q.get('lat'), DEF.lat), lon = num(q.get('lon'), DEF.lon);
      if (ep === 'config') {
        const hasPower = !!((env.HA_URL && env.HA_TOKEN) || env.POWER_CSV);
        return send(res, 200, { lat, lon, arrays: ARRAYS, inverterW: num(env.INVERTER_W, 0) || null, defaultMode: env.HA_URL && env.HA_POWER_ENTITIES ? 'live' : 'reel', capabilities: { measure: hasPower, editLocation: true, geocode: true } });
      }
      if (ep === 'terrain' || ep === 'map') {
        const t = ensureTerrain(lat, lon);
        if (!t.ready) return send(res, 202, { status: 'generating' });
        return send(res, 200, fs.readFileSync(path.join(t.dir, ep + '.json')), 'application/json', 'private, max-age=86400');
      }
      if (ep === 'weather') {
        const rows = await getWeather({ lat, lon, startMs: num(q.get('start'), Date.now() - 864e5), endMs: num(q.get('end'), Date.now()), cache: wxCache });
        return send(res, 200, rows);
      }
      if (ep === 'power_now') {
        const r = await powerNow();
        return r ? send(res, 200, r) : send(res, 404, { error: 'puissance instantanée indisponible' });
      }
      if (ep === 'import_status') {
        if (!env.POWER_CSV) return send(res, 200, { dir: null, files: [] });
        const c = csvLoad(env.POWER_CSV);
        return send(res, 200, { dir: env.POWER_CSV, exists: true, files: [{ name: env.POWER_CSV.split('/').pop(), format: c.points.length ? '5min' : 'horaire', rows: c.points.length || c.rows.length }] });
      }
      if (ep === 'power_fine') {
        const r = await powerFine(num(q.get('start'), Date.now() - 10 * 864e5), num(q.get('end'), Date.now()), clampStep(num(q.get('step'), 300)) * 1000);
        return r ? send(res, 200, r) : send(res, 404, { error: 'historique fin indisponible' });
      }
      if (ep === 'power') {
        const rows = await power(num(q.get('start'), 0), num(q.get('end'), Date.now()));
        return rows ? send(res, 200, rows) : send(res, 404, { error: 'aucune source de mesures' });
      }
      if (ep === 'calibration') {
        const f = path.join(DATA, `calibration_${key(lat, lon)}.json`);
        if (req.method === 'PUT') {
          let body = '';
          for await (const c of req) { body += c; if (body.length > 65536) return send(res, 413, { error: 'trop volumineux' }); }
          const cal = cleanCalibration(JSON.parse(body));
          fs.writeFileSync(f, JSON.stringify(cal));
          return send(res, 200, cal);
        }
        return send(res, 200, fs.existsSync(f) ? cleanCalibration(JSON.parse(fs.readFileSync(f, 'utf8'))) : { obstacles: [], scale: 1 });
      }
      if (ep === 'geocode') {
        const r = await fetch('https://data.geopf.fr/geocodage/search?limit=3&q=' + encodeURIComponent(q.get('q') || ''));
        const j = await r.json();
        return send(res, 200, (j.features || []).map(f => ({ label: f.properties.label, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] })));
      }
      return send(res, 404, { error: 'inconnu' });
    }
    // statique : /core/* depuis core/, le reste depuis app/
    const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname);
    const file = path.normalize(path.join(rel.startsWith('/core/') ? ROOT : path.join(ROOT, 'app'), rel));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'introuvable', 'text/plain');
    return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
  } catch (e) {
    return send(res, e instanceof RateLimited ? 429 : 500, { error: e.message });
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = +(env.PORT || 8080);
  server.listen(port, () => console.log(`Météo solaire 3D : http://localhost:${port}`));
}
