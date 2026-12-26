// Panneau HA : iframe de l'interface 3D ; le jeton d'accès est transmis par postMessage (jamais dans l'URL).
class SolarWeather3DPanel extends HTMLElement {
  set hass(h) { this._hass = h; this._bar(); this._send(); }
  set panel(p) { this._panel = p; this._build(); }
  set narrow(n) { this._narrow = n; this._bar(); }
  // Barre avec le menu de HA quand la barre latérale est masquée (téléphone).
  _bar() {
    if (!this._head) return;
    const show = !!this._narrow || this._hass?.dockedSidebar === 'always_hidden';
    this._head.style.display = show ? 'flex' : 'none';
  }
  _build() {
    if (this._frame || !this._panel) return;
    const { api, static: base } = this._panel.config;
    // Le conteneur de HA n'impose pas toujours de hauteur : on prend tout l'espace restant de la fenêtre.
    this.style.cssText = 'display:flex;flex-direction:column;width:100%;overflow:hidden';
    this._fit = () => { this.style.height = Math.max(240, window.innerHeight - this.getBoundingClientRect().top) + 'px'; };
    this._fit();
    window.addEventListener('resize', this._fit);
    this._frame = document.createElement('iframe');
    this._frame.style.cssText = 'border:0;width:100%;flex:1 1 auto;min-height:0;display:block';
    this._frame.src = `${base}/index.html?api=${encodeURIComponent(api)}&auth=ha`;
    this._head = document.createElement('div');
    this._head.style.cssText = 'display:none;flex:0 0 auto;align-items:center;gap:8px;height:var(--header-height,56px);padding:0 4px;' +
      'background:var(--app-header-background-color,#03a9f4);color:var(--app-header-text-color,#fff);font-size:20px';
    const menu = document.createElement('button');
    menu.type = 'button'; menu.textContent = '☰'; menu.setAttribute('aria-label', 'Menu');
    menu.style.cssText = 'width:48px;height:48px;border:0;background:none;color:inherit;font-size:22px;cursor:pointer';
    menu.addEventListener('click', () => this.dispatchEvent(new CustomEvent('hass-toggle-menu', { bubbles: true, composed: true })));
    this._head.append(menu, 'Météo solaire 3D');
    this.append(this._head, this._frame);
    this._bar();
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
// après une mise à jour, le module arrive sous une nouvelle adresse dans une page qui a déjà l'élément
if (!customElements.get('solar-weather-3d-panel')) customElements.define('solar-weather-3d-panel', SolarWeather3DPanel);
