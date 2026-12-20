// Panneau HA : iframe de l'interface 3D ; le jeton d'accès est transmis par postMessage (jamais dans l'URL).
class SolarWeather3DPanel extends HTMLElement {
  set hass(h) { this._hass = h; this._send(); }
  set panel(p) { this._panel = p; this._build(); }
  set narrow(_) {}
  _build() {
    if (this._frame || !this._panel) return;
    const { api, static: base } = this._panel.config;
    this.style.cssText = 'display:block;height:100%';
    this._frame = document.createElement('iframe');
    this._frame.style.cssText = 'border:0;width:100%;height:100%;display:block';
    this._frame.src = `${base}/index.html?api=${encodeURIComponent(api)}&auth=ha&mode=reel`;
    this.appendChild(this._frame);
    this._onMsg = e => { if (e.source === this._frame.contentWindow && e.data?.type === 'sw3d-ready') this._send(); };
    window.addEventListener('message', this._onMsg);
  }
  async _send() {
    const h = this._hass; if (!h || !this._frame?.contentWindow) return;
    try { await h.auth.refreshAccessToken?.(); } catch (_) {}
    const token = h.auth?.data?.access_token ?? h.auth?.accessToken;
    if (token) this._frame.contentWindow.postMessage({ type: 'sw3d-token', token }, location.origin);
  }
  disconnectedCallback() { window.removeEventListener('message', this._onMsg); }
}
customElements.define('solar-weather-3d-panel', SolarWeather3DPanel);
