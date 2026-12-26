// Client météo : Open-Meteo (archive + prévision) avec cache, repli NASA POWER.
// Le rayonnement vient du satellite pour les heures écoulées qu'il couvre, sinon de l'archive ou de la prévision.
// Contrat de sortie : [{t, ghi, dni, dhi, cloud_low, cloud_mid, cloud_high, temp, precip, snow}]
// t = DÉBUT de l'heure (ms UTC). Open-Meteo étiquette l'heure par sa fin : on retire 1 h.
// Le modèle solaire doit donc être évalué au milieu de l'heure (t + 30 min), comme les statistiques HA (début de période).
const HOUR = 3600e3;
export const HOURLY = ['shortwave_radiation', 'direct_normal_irradiance', 'diffuse_radiation', 'temperature_2m',
  'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high', 'precipitation', 'snowfall'];

const iso = ms => new Date(ms).toISOString().slice(0, 10);
const parseOM = s => Date.parse(s + ':00Z') - HOUR;

/** Mappe la réponse JSON Open-Meteo vers le contrat du cœur. */
export function fromOpenMeteo(json) {
  const h = json.hourly, out = [];
  for (let i = 0; i < h.time.length; i++) {
    if (h.shortwave_radiation[i] == null) continue; // heures futures / manquantes
    out.push({ t: parseOM(h.time[i]), ghi: h.shortwave_radiation[i], dni: h.direct_normal_irradiance[i], dhi: h.diffuse_radiation[i],
      cloud_low: h.cloud_cover_low[i], cloud_mid: h.cloud_cover_mid[i], cloud_high: h.cloud_cover_high[i],
      temp: h.temperature_2m[i], precip: h.precipitation[i], snow: h.snowfall[i] });
  }
  return out;
}

/** Remplace le rayonnement des heures écoulées par la mesure satellite, quand elle est complète. */
export function withSatellite(rows, json, now = Date.now()) {
  const h = json.hourly, sat = new Map();
  for (let i = 0; i < h.time.length; i++) {
    const t = parseOM(h.time[i]), ghi = h.shortwave_radiation[i], dni = h.direct_normal_irradiance[i], dhi = h.diffuse_radiation[i];
    if (ghi != null && dni != null && dhi != null && t + HOUR <= now) sat.set(t, { ghi, dni, dhi });
  }
  return rows.map(r => ({ ...r, ...sat.get(r.t) }));
}

/** Mappe NASA POWER (horaire, UTC, -999 = absent). Pas de nuages détaillés : cloud_* = null. */
export function fromNasa(json) {
  const p = json.properties.parameter, out = [];
  for (const k of Object.keys(p.ALLSKY_SFC_SW_DWN)) {
    const v = p.ALLSKY_SFC_SW_DWN[k];
    if (v === -999) continue;
    const t = Date.UTC(+k.slice(0, 4), +k.slice(4, 6) - 1, +k.slice(6, 8), +k.slice(8, 10));
    const T = p.T2M?.[k];
    out.push({ t, ghi: v, dni: null, dhi: null, cloud_low: null, cloud_mid: null, cloud_high: null, temp: T === -999 ? null : T ?? null, precip: null, snow: null });
  }
  return out;
}

/** Stockage de cache : { get(key) → value|undefined, set(key, value) }. */
export const memoryCache = () => { const m = new Map(); return { get: k => m.get(k), set: (k, v) => void m.set(k, v) }; };

export class RateLimited extends Error { constructor(msg, retryAfter) { super(msg); this.retryAfter = retryAfter; } }

async function getJson(url, { fetchFn = fetch, retries = 3, sleep = ms => new Promise(r => setTimeout(r, ms)), signal } = {}) {
  for (let k = 0; ; k++) {
    const r = await fetchFn(url, { signal });
    if (r.status === 429) {
      const body = await r.text().catch(() => '');
      // « limite quotidienne » : inutile d'insister avant le lendemain ; limite par minute/heure : on patiente.
      if (/daily/i.test(body) || k >= retries) throw new RateLimited('Open-Meteo: quota dépassé (429)', Number(r.headers?.get?.('retry-after')) || null);
      await sleep(5000 * 2 ** k);
      continue;
    }
    if (r.status >= 500 && k < retries) { await sleep(2000 * 2 ** k); continue; } // erreur serveur passagère
    if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
    return r.json();
  }
}

/** Découpe [startMs, endMs] en mois civils UTC → [{key, start, end}]. */
export function monthChunks(startMs, endMs) {
  const out = [], s = new Date(startMs); // chaque mois est entier : c'est ce qui est mis en cache
  let y = s.getUTCFullYear(), m = s.getUTCMonth();
  for (;;) {
    const a = Date.UTC(y, m, 1), b = Date.UTC(y, m + 1, 0);
    if (a > endMs) break;
    out.push({ key: `${y}-${String(m + 1).padStart(2, '0')}`, start: a, end: b });
    m++; if (m > 11) { m = 0; y++; }
  }
  return out;
}

/**
 * Météo horaire Open-Meteo pour [startMs, endMs] (UTC), mise en cache par mois.
 * Les mois terminés (plus de 7 jours) sont conservés indéfiniment ; le mois courant a une durée de vie de `ttlMs`.
 */
export async function getWeather({ lat, lon, startMs, endMs, cache = memoryCache(), fetchFn = fetch, now = Date.now(), ttlMs = 3 * HOUR, sleep }) {
  const rows = [];
  for (const c of monthChunks(startMs, endMs)) {
    const key = `om3:${lat.toFixed(3)},${lon.toFixed(3)}:${c.key}`;
    const done = c.end < now - 7 * 24 * HOUR;
    const hit = cache.get(key);
    // définitif seulement s'il a été lu après la fin du mois ; resté sans réponse du satellite, il est redemandé
    const final = done && hit?.sat && hit.at > c.end + 8 * 24 * HOUR;
    let data = hit && (final || now - hit.at < ttlMs) ? hit.rows : null;
    if (!data) {
      const recent = c.end >= now - 5 * 24 * HOUR; // l'archive a ~5 jours de retard : prévision + past_days
      const common = `latitude=${lat}&longitude=${lon}&hourly=${HOURLY.join(',')}&timezone=UTC`;
      const url = recent
        ? `https://api.open-meteo.com/v1/forecast?${common}&past_days=${Math.min(92, Math.ceil((now - c.start) / 864e5) + 1)}&forecast_days=2`
        : `https://archive-api.open-meteo.com/v1/archive?${common}&start_date=${iso(c.start)}&end_date=${iso(c.end)}`;
      const satUrl = `https://satellite-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}&hourly=${HOURLY.slice(0, 3).join(',')}`
        + `&models=satellite_radiation_seamless&timezone=UTC&start_date=${iso(c.start)}&end_date=${iso(Math.min(c.end, now))}`;
      try {
        const [base, sat] = await Promise.all([
          getJson(url, { fetchFn, sleep }).then(fromOpenMeteo),
          getJson(satUrl, { fetchFn, sleep, retries: 1, signal: AbortSignal.timeout(20e3) }).catch(() => null),
        ]);
        data = sat?.hourly ? withSatellite(base, sat, now) : base;
        cache.set(key, { at: now, rows: data, sat: !!sat?.hourly });
      } catch (e) {
        if (hit) data = hit.rows; // reprise après 429 : on sert le cache périmé plutôt que rien
        else throw e;
      }
    }
    rows.push(...data.filter(r => r.t >= c.start && r.t < c.end + 24 * HOUR));
  }
  const seen = new Set();
  return rows.filter(r => r.t >= startMs && r.t <= endMs + 23 * HOUR && !seen.has(r.t) && seen.add(r.t)).sort((a, b) => a.t - b.t);
}
