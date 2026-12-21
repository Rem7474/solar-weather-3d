// Panneau HA : iframe de l'interface 3D ; le jeton d'accès est transmis par postMessage (jamais dans l'URL).
class SolarWeather3DPanel extends HTMLElement {
  set hass(h) { this._hass = h; this._send(); }
  set panel(p) { this._panel = p; this._build(); }
  set narrow(_) {}
  _build() {
    if (this._frame || !this._panel) return;
    const { api, static: base } = this._panel.config;
    // Le conteneur de HA n'impose pas toujours de hauteur : on prend tout l'espace restant de la fenêtre.
    this.style.cssText = 'display:block;width:100%;overflow:hidden';
    this._fit = () => { this.style.height = Math.max(240, window.innerHeight - this.getBoundingClientRect().top) + 'px'; };
    this._fit();
    window.addEventListener('resize', this._fit);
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
  connectedCallback() {
    if (!this._fit) return;
    this._fit();
    window.addEventListener('resize', this._fit);
    window.addEventListener('message', this._onMsg);
  }
  disconnectedCallback() {
    window.removeEventListener('message', this._onMsg);
    window.removeEventListener('resize', this._fit);
  }
}
customElements.define('solar-weather-3d-panel', SolarWeather3DPanel);
