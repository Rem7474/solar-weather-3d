// Inversion : puissance mesurée → indice de clarté → couvert nuageux, avec garde-fous.
import { clearSky, sunPosition } from './solar.js';
import { hourPower } from './project.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/**
 * kt_eff = P mesurée / P ciel clair simulé (même installation, même heure UTC de début).
 * Garde-fous : écrêtage (borne basse seulement), masque d'horizon (peu fiable), nuit.
 * Retourne { kt, cloud, censored, reliable, reason }.
 */
export function invertHour(install, t, p_meas, tempAir = 10) {
  const sp = sunPosition(t + 1800e3, install.lat, install.lon);
  if (sp.el <= 0.03) return { kt: null, cloud: null, censored: false, reliable: false, reason: 'nuit' };
  const cs = clearSky(sp.el);
  const sim = hourPower(install, { t, ghi: cs.ghi, dni: cs.dni, dhi: cs.dhi, temp: tempAir });
  if (sim.shade < 0.5) return { kt: null, cloud: null, censored: false, reliable: false, reason: 'ombre' };
  if (sim.p_w < 30) return { kt: null, cloud: null, censored: false, reliable: false, reason: 'trop faible' };
  const censored = install.inverterW ? p_meas >= 0.97 * install.inverterW : false;
  const kt = clamp(p_meas / sim.p_w, 0, 1.15);
  // inverse de ghi = ghics·(1 − 0,75·c^3,4)
  const cloud = clamp((1 - Math.min(kt, 1)) / 0.75, 0, 1) ** (1 / 3.4);
  return { kt, cloud, censored, reliable: true, reason: censored ? 'écrêté (borne basse)' : '' };
}

export const invertSeries = (install, measured, temps = {}) => measured.map(m => ({ t: m.t, ...invertHour(install, m.t, m.p_w, temps[m.t] ?? 10) }));
