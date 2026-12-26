// Cœur du modèle solaire. JS pur, aucune dépendance à Home Assistant.
// Temps : millisecondes Unix (UTC). Azimuts : convention compas (0 = nord, 90 = est, 180 = sud).
export const RAD = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function dayOfYear(tMs) {
  const d = new Date(tMs);
  return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5);
}

/** Position du soleil. Retourne { el, az } en radians (az compas). */
export function sunPosition(tMs, latDeg, lonDeg) {
  const doy = dayOfYear(tMs), d = new Date(tMs);
  const utcH = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  const lat = latDeg * RAD;
  const dec = 23.44 * RAD * Math.sin(2 * Math.PI * (284 + doy) / 365);
  const B = 2 * Math.PI * (doy - 81) / 364;
  const eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B); // minutes
  const solar = utcH + lonDeg / 15 + eot / 60;
  const H = (solar - 12) * 15 * RAD;
  const sinEl = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H);
  const el = Math.asin(clamp(sinEl, -1, 1));
  const azS = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat));
  return { el, az: (azS + Math.PI + 2 * Math.PI) % (2 * Math.PI) };
}

/** Ciel clair de Meinel : { dni, dhi, ghi } en W/m². */
export function clearSky(el) {
  const s = Math.sin(el);
  if (s <= 0.012) return { dni: 0, dhi: 0, ghi: 0 };
  const am = 1 / (s + 0.50572 * Math.pow(el / RAD + 6.07995, -1.6364));
  const dni = 1353 * Math.pow(0.7, Math.pow(am, 0.678));
  const dhi = 0.11 * dni;
  return { dni, dhi, ghi: dni * s + dhi };
}

/** Séparation GHI → DHI (Erbs). kt = indice de clarté. */
export function erbsDiffuseFraction(kt) {
  if (kt <= 0.22) return 1 - 0.09 * kt;
  if (kt <= 0.8) return 0.9511 - 0.1604 * kt + 4.388 * kt ** 2 - 16.638 * kt ** 3 + 12.336 * kt ** 4;
  return 0.165;
}

/** Facteur de masque d'horizon (0 = masqué, 1 = dégagé), transition douce ±1,5°. horizonFn(azRad) → élévation rad. */
export function horizonFactor(sp, horizonFn) {
  const hz = horizonFn ? horizonFn(sp.az) : 0;
  return smooth(hz - 1.5 * RAD, hz + 1.5 * RAD, sp.el);
}

/** Rayonnement dans le plan des panneaux (W/m²), parts directe et diffuse. ghi mesuré/météo ; dni/dhi optionnels (sinon Erbs). */
export function planeParts({ ghi, dni, dhi }, sp, tiltDeg, azDeg, { albedo = 0.2, shade = 1 } = {}) {
  const s = Math.sin(sp.el);
  if (s <= 0.012 || !(ghi > 0)) return { beam: 0, diffuse: 0 };
  if (dhi == null || dni == null) {
    const cs = clearSky(sp.el);
    const kt = clamp(ghi / Math.max(cs.ghi, 1), 0, 1.2);
    dhi = ghi * erbsDiffuseFraction(kt);
    dni = Math.max(0, (ghi - dhi) / s);
    dni = Math.min(dni, cs.dni * 1.1);
  }
  const tl = tiltDeg * RAD, ap = azDeg * RAD, cosB = Math.cos(tl);
  const sx = Math.sin(sp.az) * Math.cos(sp.el), sz = -Math.cos(sp.az) * Math.cos(sp.el);
  const nx = Math.sin(tl) * Math.sin(ap), nz = -Math.sin(tl) * Math.cos(ap);
  const cosI = Math.max(0, sx * nx + s * cosB + sz * nz);
  const direct = dni * shade;
  const g = dhi + direct * s;
  return { beam: direct * cosI, diffuse: dhi * (1 + cosB) / 2 + albedo * g * (1 - cosB) / 2 };
}

/** Rayonnement total dans le plan des panneaux (W/m²). */
export function planeOfArray(wx, sp, tiltDeg, azDeg, opts) {
  const p = planeParts(wx, sp, tiltDeg, azDeg, opts);
  return p.beam + p.diffuse;
}

/** Température de cellule (°C). tInverter prioritaire si fournie. */
export const cellTemp = (tAir, poa) => tAir + 0.03 * poa;

/** Puissance DC d'un pan (W), avant écrêtage. */
export function arrayPower(poa, kwc, tCell, eff = 0.90, gamma = 0.0035) {
  return Math.max(0, kwc * 1000 * (poa / 1000) * eff * (1 - gamma * (tCell - 25)));
}

/** Puissance DC du modèle à l'instant wx.t, parts directe et diffuse (W), tous pans, sans calibration. */
export function dcComponents(install, wx) {
  const sp = sunPosition(wx.t, install.lat, install.lon), shade = horizonFactor(sp, install.horizonFn);
  let beam = 0, diffuse = 0;
  for (const a of install.arrays) {
    const p = planeParts(wx, sp, a.tilt, a.az, { albedo: wx.snow > 0 ? 0.6 : 0.2, shade }), poa = p.beam + p.diffuse;
    if (!poa) continue;
    const dc = arrayPower(poa, a.kwc, cellTemp(wx.temp ?? 10, poa), install.eff);
    beam += dc * p.beam / poa; diffuse += dc * p.diffuse / poa;
  }
  return { beam, diffuse, sp, shade };
}

/**
 * Production d'une installation.
 * install = { lat, lon, arrays:[{kwc,tilt,az}], inverterW, eff?, horizonFn? }
 * wx = { t, ghi, dni?, dhi?, temp, snow? } → { p_w, poa:[...] }
 */
export function simulate(install, wx) {
  const sp = sunPosition(wx.t, install.lat, install.lon);
  const shade = horizonFactor(sp, install.horizonFn);
  let total = 0;
  const poa = install.arrays.map(a => {
    const v = planeOfArray(wx, sp, a.tilt, a.az, { albedo: wx.snow > 0 ? 0.6 : 0.2, shade });
    total += arrayPower(v, a.kwc, cellTemp(wx.temp ?? 10, v), install.eff);
    return v;
  });
  const p_w = install.inverterW ? Math.min(total, install.inverterW) : total;
  return { p_w, p_dc_w: total, poa, sp, shade };
}
