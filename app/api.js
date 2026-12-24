// Adaptateur de données : le même contrat d'API est servi par l'intégration HA et par la web app.
//   GET config                       → { lat, lon, arrays:[{kwc,tilt,az}], inverterW, capabilities:{measure, editLocation, geocode} }
//   GET terrain?lat&lon              → terrain.json (grille polaire)
//   GET map?lat&lon                  → map.json (plan local)
//   GET weather?lat&lon&start&end    → [{t, ghi, dni, dhi, cloud_*, temp, precip, snow}] (t = début d'heure, ms UTC)
//   GET power?start&end              → [{t, p_w, temp_c?}] (mode Mesure uniquement)
//   GET|PUT calibration?lat&lon      → { obstacles:[{az_from,az_to,el,label?}], scale, calibrated_at? } (PUT : corps JSON)
//   GET power_fine?start&end&step    → { rows:[{t, dt, p_w, cover}], intervals:{entité: s}, dropped } (historique brut, pas de `step` s)
//   GET power_now                    → { t, p_w, n, of, age_s } puissance instantanée actuelle (mode temps réel)
//   GET geocode?q                    → [{label, lat, lon}] (web app)
// Le jeton HA éventuel arrive par postMessage {type:'sw3d-token', token}.
export function createApi(base = 'api/', opts = {}) {
  let token = null;
  const params = new URLSearchParams(location.search);
  if (params.get('api')) base = params.get('api');
  if (!base.endsWith('/')) base += '/';
  const waitToken = params.get('auth') === 'ha'
    ? new Promise(res => { const to = setTimeout(res, 3000); addEventListener('message', e => { if (e.data?.type === 'sw3d-token') { token = e.data.token; clearTimeout(to); res(); } }); parent.postMessage({ type: 'sw3d-ready' }, '*'); })
    : Promise.resolve();
  async function get(path, q = {}) {
    await waitToken;
    const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v != null)).toString();
    let r;
    for (let k = 0; k < 120; k++) { // 202 = génération du relief/plan en cours (premier accès à un lieu)
      r = await fetch(base + path + (qs ? '?' + qs : ''), token ? { headers: { Authorization: 'Bearer ' + token } } : {});
      if (r.status !== 202) break;
      opts.onWait?.(path, k);
      await new Promise(res => setTimeout(res, 3000));
    }
    if (!r.ok) { const e = new Error(`${path}: HTTP ${r.status}`); e.status = r.status; throw e; }
    return r.json();
  }
  return {
    config: () => get('config'),
    terrain: (lat, lon) => get('terrain', { lat, lon, v: 2 }),
    map: (lat, lon) => get('map', { lat, lon }),
    weather: (lat, lon, start, end) => get('weather', { lat, lon, start, end }),
    power: (start, end) => get('power', { start, end }),
    powerNow: () => get('power_now'),
    importStatus: () => get('import_status'),
    powerFine: (start, end, step = 300) => get('power_fine', { start, end, step }),
    geocode: q => get('geocode', { q }),
    calibration: (lat, lon) => get('calibration', { lat, lon }),
    saveCalibration: async (lat, lon, data) => {
      await waitToken;
      const r = await fetch(`${base}calibration?lat=${lat}&lon=${lon}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(data) });
      if (!r.ok) { const e = new Error(`calibration: HTTP ${r.status}`); e.status = r.status; throw e; }
      return r.json();
    },
  };
}

/** Décalage Europe/Paris (minutes) à un instant UTC donné. */
export function parisOffsetMin(utcMs) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    .formatToParts(new Date(utcMs)).reduce((o, x) => (o[x.type] = +x.value, o), {});
  return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(utcMs / 60000) * 60000) / 60000;
}

/** (année, jour de l'année, minutes locales Paris) → ms UTC. */
export function localToUtc(year, doy, min) {
  const guess = Date.UTC(year, 0, doy) + min * 60000;
  let off = parisOffsetMin(guess - 3600e3);
  off = parisOffsetMin(guess - off * 60000);
  return guess - off * 60000;
}
