/* ---------- Couleur du thème, mode clair/sombre, ambiance et identité ---------- */
const EXPLICIT_THEMES = [['jade', 'Jade'], ['ocean', 'Océan'], ['indigo', 'Indigo'], ['amethyst', 'Améthyste'],
  ['rose', 'Rose'], ['coral', 'Corail'], ['amber', 'Ambre'], ['glacier', 'Glacier']];
const THEMES = [['auto', 'Du thème (auto)'], ...EXPLICIT_THEMES];
const THEME_SWATCHES = {
  jade: '#57ad87', ocean: '#4f9fc4', indigo: '#7d87d6', amethyst: '#a27fd1',
  rose: '#cf7da3', coral: '#d6876c', amber: '#c9a24f', glacier: '#8fa6bd',
};
const themeName = id => (THEMES.find(([k]) => k === id) || THEMES[0])[1];
let appThemeId = THEMES.some(([k]) => k === store.get('theme')) ? store.get('theme') : 'auto';
let loginThemeId = store.get('loginTheme', 'meme');
if (loginThemeId !== 'meme' && !THEMES.some(([k]) => k === loginThemeId)) loginThemeId = 'meme';
let currentScreen = 'login';

function syncThemeCaption() {
  const amb = AMBIANCES.find(([k]) => k === currentAmbiance()) || AMBIANCES[0];
  const autoHex = isLightMode() ? amb[6] : amb[5];
  for (const d of document.querySelectorAll('.sw-dot[data-accent="auto"]')) d.style.background = autoHex;
  for (const capEl of document.querySelectorAll('.theme-caption')) {
    capEl.textContent = appThemeId === 'auto'
      ? `Utilise automatiquement la couleur signature du thème ${amb[1]}.`
      : `Surcharge personnalisée active — l’ambiance de fond du thème ${amb[1]} reste préservée.`;
  }
}

function syncEffectiveAccent() {
  const eff = currentScreen !== 'app' && loginThemeId !== 'meme' ? loginThemeId : appThemeId;
  if (!eff || eff === 'auto') delete document.documentElement.dataset.accent;
  else document.documentElement.dataset.accent = eff;
  syncThemeCaption();
  sky.retint();
  if (typeof dust !== 'undefined') dust.retint();
  if (typeof tabs !== 'undefined') for (const t of tabs) if (t.term) t.term.options.theme = termTheme();
}

function applyTheme(id) {
  if (!THEMES.some(([k]) => k === id)) id = 'auto';
  appThemeId = id;
  store.set('theme', id);
  syncEffectiveAccent();
  for (const g of document.querySelectorAll('.swatches:not(.login-swatches)'))
    for (const b of g.children) { b.setAttribute('aria-checked', b.dataset.id === id); b.tabIndex = b.dataset.id === id ? 0 : -1; }
  return id;
}

function applyLoginTheme(id) {
  if (id !== 'meme' && !THEMES.some(([k]) => k === id)) id = 'meme';
  loginThemeId = id;
  store.set('loginTheme', id);
  syncEffectiveAccent();
  return id;
}

// Mode d'affichage : sombre, clair ou automatique (suit le système).
const UI_MODES = [['dark', 'Sombre'], ['light', 'Clair'], ['auto', 'Automatique']];
let uiMode = ['dark', 'light', 'auto'].includes(store.get('mode')) ? store.get('mode') : 'dark';
const lightMedia = window.matchMedia?.('(prefers-color-scheme: light)');
const isLightMode = () => uiMode === 'light' || (uiMode === 'auto' && !!lightMedia?.matches);
function syncThemeColor() {
  const amb = AMBIANCES.find(([k]) => k === currentAmbiance()) || AMBIANCES[0];
  const color = isLightMode() ? amb[4] : amb[3];
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', color);
}
function syncThemeToggle() {
  const btn = $('#themeToggle');
  if (!btn) return;
  const light = isLightMode();
  const label = light ? 'Mode sombre' : 'Mode clair';
  btn.title = label;
  btn.setAttribute('aria-label', label);
  btn.querySelector('use')?.setAttribute('href', light ? '#i-moon' : '#i-sun');
}
function applyMode(m) {
  if (!['dark', 'light', 'auto'].includes(m)) m = 'dark';
  uiMode = m;
  store.set('mode', m);
  document.documentElement.dataset.mode = isLightMode() ? 'light' : 'dark';
  syncThemeColor();
  syncThemeToggle();
  syncThemeCaption();
  for (const b of document.querySelectorAll('[data-ui-mode]')) b.setAttribute('aria-pressed', b.dataset.uiMode === m);
  sky.retint();
  if (typeof dust !== 'undefined') dust.retint();
  if (typeof tabs !== 'undefined') for (const t of tabs) if (t.term) t.term.options.theme = termTheme();
  return m;
}
function toggleThemeMode() {
  const next = isLightMode() ? 'dark' : 'light';
  applyMode(next);
  if (!$('#app')?.hidden) api('/api/settings', 'PUT', { uiMode: next }).catch(() => {});
}
$('#themeToggle')?.addEventListener('click', toggleThemeMode);
lightMedia?.addEventListener?.('change', () => { if (uiMode === 'auto') applyMode('auto'); });

// Densité d'affichage : confortable ou compacte.
const UI_DENSITIES = [['comfortable', 'Confort'], ['compact', 'Compact']];
let uiDensity = ['comfortable', 'compact'].includes(store.get('density')) ? store.get('density') : 'comfortable';
function applyDensity(d) {
  if (!['comfortable', 'compact'].includes(d)) d = 'comfortable';
  uiDensity = d;
  store.set('density', d);
  document.documentElement.dataset.density = d;
  return d;
}
const currentDensity = () => uiDensity;
applyDensity(uiDensity);

// Identité personnalisée (nom + sous-titre).
const brand = { appName: store.get('appName', ''), subtitle: store.get('subtitle', '') };
function applyBrand({ appName, subtitle } = {}) {
  if (appName !== undefined) { brand.appName = String(appName || '').trim().slice(0, 48); store.set('appName', brand.appName); }
  if (subtitle !== undefined) { brand.subtitle = String(subtitle || '').trim().slice(0, 64); store.set('subtitle', brand.subtitle); }
  const display = brand.appName || 'CometSSH';
  document.title = display;
  const sideName = $('#sideBrandName'); if (sideName) sideName.textContent = display;
  const customTitle = $('#loginBrandName'), logoImg = $('#loginLogoImg');
  if (customTitle && logoImg) {
    if (brand.appName) { customTitle.textContent = brand.appName; customTitle.hidden = false; logoImg.hidden = true; }
    else { customTitle.hidden = true; logoImg.hidden = false; }
  }
  const subEl = $('#loginBrandSub'); if (subEl) subEl.textContent = brand.subtitle || 'Accès sécurisé à votre infrastructure.';
  return brand;
}
applyBrand();
if (typeof APP_VERSION === 'string' && APP_VERSION) {
  const v = 'v' + APP_VERSION;
  for (const id of ['#appVersion', '#setVersion']) { const n = $(id); if (n) n.textContent = v; }
}
// Thèmes visuels (Sombre + déclinaison Claire assortie) : [id, label, desc, darkBg, lightBg, darkAccent, lightAccent]
const AMBIANCES = [
  ['graphite', 'Graphite', 'Ardoise équilibrée d’origine.', '#09090b', '#f4f5f8', '#57ad87', '#2b8a62'],
  ['noir', 'OLED Noir pur', 'Contraste maximal.', '#000000', '#ffffff', '#57ad87', '#2b8a62'],
  ['nuit', 'Nuit polaire', 'Bleu nocturne profond.', '#070b14', '#edf2f9', '#4f9fc4', '#0284c7'],
  ['moka', 'Moka Café', 'Brun chaud & crème.', '#140f0c', '#f6f0e9', '#d4915e', '#a46234'],
  ['catppuccin', 'Catppuccin', 'Mocha sombre / Latte clair.', '#181825', '#eff1f5', '#cba6f7', '#8839ef'],
  ['gruvbox', 'Gruvbox', 'Terreux & ambré.', '#1d2021', '#fbf1c7', '#fabd2f', '#b57614'],
  ['nord', 'Nord', 'Arctique & glacier.', '#242933', '#eceff4', '#88c0d0', '#5e81ac'],
  ['tokyo', 'Tokyo Night', 'Néon nocturne / Jour.', '#16161e', '#e1e2e7', '#7aa2f7', '#2e7de9'],
  ['dracula', 'Dracula', 'Violet & magenta.', '#21222c', '#f6f5fa', '#bd93f9', '#7c3aed'],
  ['rose-pine', 'Rosé Pine', 'Velours & aube rosée.', '#15131f', '#faf4ed', '#ebbcba', '#c96f6b'],
  ['forest', 'Everforest', 'Vert forêt organique.', '#1a2023', '#fdf6e3', '#a7c080', '#6e9438'],
];
function applyAmbiance(id) {
  if (!AMBIANCES.some(([k]) => k === id)) id = 'graphite';
  document.documentElement.dataset.bg = id;
  store.set('ambiance', id);
  syncThemeColor();
  syncThemeCaption();
  sky.retint();
  if (typeof dust !== 'undefined') dust.retint();
  if (typeof tabs !== 'undefined') for (const t of tabs) if (t.term) t.term.options.theme = termTheme();
  for (const b of document.querySelectorAll('.amb')) { b.setAttribute('aria-checked', b.dataset.bg === id); b.tabIndex = b.dataset.bg === id ? 0 : -1; }
  return id;
}
// Transparence des fenêtres (0 à 60 %) : les fonds deviennent translucides et floutent ce qui est derrière
// (fond d'écran, animation). Les terminaux restent au moins à 70 % opaques via le réglage global,
// et SSH / SFTP disposent en plus de leur propre glissière indépendante (0 à 100 %).
const TERM_BGS = [
  ['neutre', 'Fond neutre'],
  ['guides', 'Guides (2 esp.)'],
  ['quadrillage', 'Quadrillage'],
  ['points', 'Points'],
  ['lignes', 'Lignes'],
];
const glassNow = () => store.get('glass', 0);
const sshGlassNow = () => {
  const v = store.get('sshGlass', null);
  return Number.isInteger(v) && v >= 0 && v <= 100 ? v : glassNow();
};
const sftpGlassNow = () => {
  const v = store.get('sftpGlass', null);
  return Number.isInteger(v) && v >= 0 && v <= 100 ? v : glassNow();
};
const sshAnimNow = () => {
  const v = store.get('sshAnim', null);
  return v === null ? sshGlassNow() > 0 : v === true;
};
const sftpAnimNow = () => {
  const v = store.get('sftpAnim', null);
  return v === null ? sftpGlassNow() > 0 : v === true;
};
const termBgNow = () => {
  const v = store.get('termBg', 'neutre');
  return TERM_BGS.some(([k]) => k === v) ? v : 'neutre';
};
const sftpBgNow = () => {
  const v = store.get('sftpBg', 'neutre');
  return TERM_BGS.some(([k]) => k === v) ? v : 'neutre';
};
const glassTerm = hex => {
  if (antiCoil()) return hex;
  const n = sshGlassNow();
  if (!n) return hex;
  let h = hex.replace('#', ''); if (h.length === 3) h = [...h].map(c => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return hex;
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${(100 - n) / 100})`;
};
function applyTermBg(id) {
  const bg = TERM_BGS.some(([k]) => k === id) ? id : 'neutre';
  document.documentElement.dataset.termBg = bg;
  store.set('termBg', bg);
  if (typeof tabs !== 'undefined') for (const t of tabs) if (t.term) t.term.options.theme = termTheme();
  return bg;
}
function applySftpBg(id) {
  const bg = TERM_BGS.some(([k]) => k === id) ? id : 'neutre';
  document.documentElement.dataset.sftpBg = bg;
  store.set('sftpBg', bg);
  return bg;
}
function applySshGlass(n) {
  const v = Number.isFinite(+n) ? Math.max(0, Math.min(100, Math.round(+n))) : 0;
  const root = document.documentElement;
  root.dataset.sshGlass = v > 0 ? '1' : '0';
  root.style.setProperty('--ssh-opq', (100 - v) + '%');
  store.set('sshGlass', v);
  if (typeof tabs !== 'undefined') for (const t of tabs) if (t.term) t.term.options.theme = termTheme();
  return v;
}
function applySftpGlass(n) {
  const v = Number.isFinite(+n) ? Math.max(0, Math.min(100, Math.round(+n))) : 0;
  const root = document.documentElement;
  root.dataset.sftpGlass = v > 0 ? '1' : '0';
  root.style.setProperty('--sftp-opq', (100 - v) + '%');
  store.set('sftpGlass', v);
  return v;
}
function applySshAnim(on) {
  const v = !!on;
  document.documentElement.dataset.sshAnim = v ? '1' : '0';
  store.set('sshAnim', v);
  if (v && sshGlassNow() === 0) applySshGlass(25);
  return v;
}
function applySftpAnim(on) {
  const v = !!on;
  document.documentElement.dataset.sftpAnim = v ? '1' : '0';
  store.set('sftpAnim', v);
  if (v && sftpGlassNow() === 0) applySftpGlass(25);
  return v;
}
function openBgPopover(anchor, cls, label, rows) {
  const existing = document.querySelector(`.bg-pop.${cls}`);
  document.querySelectorAll('.bg-pop').forEach(x => x.remove());
  if (existing) { anchor.setAttribute('aria-expanded', 'false'); return; }
  const pop = el('div', { className: `bg-pop ${cls}`, role: 'dialog', 'aria-label': label }, ...rows);
  document.body.append(pop);
  anchor.setAttribute('aria-expanded', 'true');
  const place = () => {
    const r = anchor.getBoundingClientRect();
    pop.style.top = Math.min(window.innerHeight - pop.offsetHeight - 10, r.bottom + 6) + 'px';
    pop.style.left = Math.max(10, Math.min(window.innerWidth - pop.offsetWidth - 10, r.right - pop.offsetWidth)) + 'px';
  };
  place();
  const dismiss = () => { pop.remove(); anchor.setAttribute('aria-expanded', 'false'); detach(); };
  const close = ev => { if (!pop.isConnected) detach(); else if (!pop.contains(ev.target) && !anchor.contains(ev.target)) dismiss(); };
  const onEsc = ev => { if (ev.key === 'Escape') dismiss(); };
  const detach = () => {
    document.removeEventListener('click', close);
    document.removeEventListener('keydown', onEsc);
    window.removeEventListener('resize', dismiss);
  };
  setTimeout(() => {
    if (!pop.isConnected) return;
    document.addEventListener('click', close);
    document.addEventListener('keydown', onEsc);
    window.addEventListener('resize', dismiss);
  }, 0);
}
function applyGlass(n) {
  if (!Number.isInteger(n) || n < 0 || n > 60 || n % 5) n = 0;
  const root = document.documentElement;
  root.classList.toggle('glass', n > 0);
  root.style.setProperty('--opq', (100 - n) + '%'); root.style.setProperty('--opq-term', Math.max(70, 100 - n) + '%');
  store.set('glass', n);
  if (store.get('sshGlass', null) === null) {
    root.dataset.sshGlass = n > 0 ? '1' : '0';
    root.style.setProperty('--ssh-opq', (100 - n) + '%');
  }
  if (store.get('sftpGlass', null) === null) {
    root.dataset.sftpGlass = n > 0 ? '1' : '0';
    root.style.setProperty('--sftp-opq', (100 - n) + '%');
  }
  if (typeof tabs !== 'undefined') for (const t of tabs) if (t.term) t.term.options.theme = termTheme();
  return n;
}
applyGlass(glassNow());
applyTermBg(termBgNow());
applySftpBg(sftpBgNow());
applySshGlass(sshGlassNow());
applySftpGlass(sftpGlassNow());
document.documentElement.dataset.sshAnim = sshAnimNow() ? '1' : '0';
document.documentElement.dataset.sftpAnim = sftpAnimNow() ? '1' : '0';
// Transparence propre à la fenêtre de connexion (0 = opaque → 100 % = transparente sans flou, 85 % par défaut).
const loginGlassNow = () => store.get('loginGlass', 85);
function applyLoginGlass(n) {
  if (!Number.isInteger(n) || n < 0 || n > 100 || n % 5) n = 85;
  document.documentElement.style.setProperty('--login-a', String((100 - n) / 100));
  store.set('loginGlass', n);
  return n;
}
applyLoginGlass(loginGlassNow());
// Fond d'écran (application + page de connexion) : assombrissement et flou réglables.
const fond = { img: null, sombre: 30, flou: 0 };
const loginFond = { img: null, sombre: 30, flou: 0 };
const WP_TYPES = ['image/png', 'image/jpeg', 'image/webp'], WP_MAX = 5 * 1024 * 1024;
const wpUrl = (img, slot = 'app') => `${slot === 'login' ? '/api/wallpaper/login' : '/api/wallpaper'}?v=${encodeURIComponent(img.v)}`;
function applyFond(p = {}) {
  Object.assign(fond, p);
  const b = $('#backdrop');
  b.querySelector('.wp').style.backgroundImage = fond.img ? `url("${wpUrl(fond.img, 'app')}")` : '';
  b.classList.toggle('has-img', !!fond.img);
  b.style.setProperty('--wp-dim', String(fond.sombre / 100)); b.style.setProperty('--wp-blur', fond.flou + 'px');
  for (const prev of document.querySelectorAll('.wp-prev[data-slot="app"]')) {
    prev.style.backgroundImage = fond.img ? `url("${wpUrl(fond.img, 'app')}")` : ''; prev.style.setProperty('--wp-dim', fond.img ? String(fond.sombre / 100) : '0');
    prev.style.filter = fond.flou ? `blur(${Math.min(fond.flou, 6) / 2}px)` : '';
  }
  return fond;
}
function applyLoginFond(p = {}) {
  Object.assign(loginFond, p);
  const sp = $('#space');
  if (sp) {
    const imgEl = sp.querySelector('.login-wp');
    if (imgEl) imgEl.style.backgroundImage = loginFond.img ? `url("${wpUrl(loginFond.img, 'login')}")` : '';
    sp.classList.toggle('has-login-wp', !!loginFond.img);
    sp.style.setProperty('--lwp-dim', String(loginFond.sombre / 100));
    sp.style.setProperty('--lwp-blur', loginFond.flou + 'px');
  }
  for (const prev of document.querySelectorAll('.wp-prev[data-slot="login"]')) {
    prev.style.backgroundImage = loginFond.img ? `url("${wpUrl(loginFond.img, 'login')}")` : ''; prev.style.setProperty('--wp-dim', loginFond.img ? String(loginFond.sombre / 100) : '0');
    prev.style.filter = loginFond.flou ? `blur(${Math.min(loginFond.flou, 6) / 2}px)` : '';
  }
  return loginFond;
}
const currentAmbiance = () => document.documentElement.dataset.bg || 'graphite';
applyAmbiance(store.get('ambiance', 'graphite'));
applyMode(uiMode);
async function saveAmbiance(id) {
  try { await api('/api/settings', 'PUT', { ambiance: id }); return true; } catch (err) { toast(err.message, 'error'); return false; }
}
function ambiancePicker(onPick) {
  const box = el('div', { className: 'amb-pick', role: 'radiogroup', 'aria-label': 'Ambiance' }, ...AMBIANCES.map(([id, label, text]) => {
    const b = el('button', { type: 'button', className: 'amb', role: 'radio', onclick: () => onPick(applyAmbiance(id)) },
      el('span', { className: 'amb-mini', ariaHidden: 'true' }, el('i'), el('b')),
      el('strong', {}, icon('check'), label), el('small', { textContent: text }));
    b.dataset.bg = id; b.setAttribute('aria-checked', id === currentAmbiance()); b.tabIndex = id === currentAmbiance() ? 0 : -1;
    return b;
  }));
  box.onkeydown = e => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!keys[e.key]) return;
    e.preventDefault();
    const i = AMBIANCES.findIndex(([k]) => k === currentAmbiance()), n = AMBIANCES.length;
    const next = AMBIANCES[(i + keys[e.key] + n) % n][0];
    onPick(applyAmbiance(next)); box.querySelector(`[data-bg="${next}"]`)?.focus();
  };
  return box;
}
const currentTheme = () => appThemeId;
applyTheme(appThemeId);
// Halos de lumière, réglables séparément : page de connexion (nébuleuse, étoiles, logo), icônes des serveurs
// (avatars, points de connexion, accueil). Un ancien réglage booléen vaut pour les deux.
const glowOf = v => v === false ? { login: false, hosts: false } : v && typeof v === 'object' ? { login: v.login !== false, hosts: v.hosts !== false } : { login: true, hosts: true };
function applyGlow(v) {
  const g = glowOf(v), root = document.documentElement;
  root.classList.toggle('no-glow-login', !g.login);
  root.classList.toggle('no-glow-hosts', !g.hosts);
  store.set('glow', g);
  sky.retint();
  for (const s of document.querySelectorAll('.glow-switch')) s.checked = g[s.dataset.zone];
  return g;
}
const glowNow = () => ({ login: !document.documentElement.classList.contains('no-glow-login'), hosts: !document.documentElement.classList.contains('no-glow-hosts') });
applyGlow(store.get('glow', true));
const TAB_TINTS = ['off', 'discret', 'marque'];
function applyTabTint(v) {
  const mode = TAB_TINTS.includes(v) ? v : 'discret';
  document.documentElement.dataset.tabTint = mode;
  store.set('tabTint', mode);
  return mode;
}
const tabTintNow = () => document.documentElement.dataset.tabTint || 'discret';
applyTabTint(store.get('tabTint', 'discret'));

/* Catalogue de personnalisation commun à CometSSH, Dockage et Cloud : teinte des panneaux, fonds prédéfinis (application et
   page de connexion), couleur des icônes, effet des barres de progression. Mêmes identifiants partout (validés côté serveur). */
const UI_SURFACES = [['default', 'Neutre', 'var(--bg2)'], ['accent', 'Assortie à l’accent', 'rgba(var(--acc-rgb),.35)'], ['navy', 'Bleu nuit', '#0c2340'],
  ['indigo', 'Indigo', '#1e1b4b'], ['emerald', 'Émeraude', '#06332a'], ['amber', 'Ambre chaud', '#35220a'],
  ['rose', 'Bordeaux', '#381220'], ['carbon', 'Carbone', '#09090b']];
const UI_BG_PRESETS = [
  ['none', 'Uni', 'none', ''],
  ['aurora', 'Aurore', 'radial-gradient(ellipse at 25% 0%,rgba(var(--amb-rgb),.32),transparent 70%),radial-gradient(ellipse at 85% 20%,rgba(var(--amb2-rgb),.22),transparent 70%)', ''],
  ['mesh', 'Halo', 'radial-gradient(circle at 20% 20%,rgba(var(--amb-rgb),.30),transparent 55%),radial-gradient(circle at 80% 80%,rgba(var(--amb2-rgb),.24),transparent 55%)', ''],
  ['sunset', 'Crépuscule', 'radial-gradient(circle at 20% 15%,rgba(251,146,60,.45),transparent 60%),radial-gradient(circle at 82% 30%,rgba(244,63,94,.4),transparent 60%),radial-gradient(circle at 50% 95%,rgba(99,102,241,.35),transparent 65%)', ''],
  ['ocean', 'Abysse', 'radial-gradient(circle at 18% 20%,rgba(6,182,212,.45),transparent 60%),radial-gradient(circle at 82% 80%,rgba(16,185,129,.35),transparent 60%),radial-gradient(circle at 50% 50%,rgba(37,99,235,.35),transparent 65%)', ''],
  ['forest', 'Forêt', 'radial-gradient(circle at 25% 15%,rgba(16,185,129,.42),transparent 62%),radial-gradient(circle at 80% 85%,rgba(132,204,22,.28),transparent 60%)', ''],
  ['cosmos', 'Cosmos', 'radial-gradient(1.5px 1.5px at 30% 35%,color-mix(in srgb,var(--text) 75%,transparent),transparent),radial-gradient(1.2px 1.2px at 72% 28%,color-mix(in srgb,var(--text) 65%,transparent),transparent),radial-gradient(circle at 25% 20%,rgba(139,92,246,.48),transparent 60%),radial-gradient(circle at 80% 85%,rgba(56,189,248,.35),transparent 60%)', ''],
  ['grid', 'Trame', 'linear-gradient(to right,rgba(148,163,184,.25) 1px,transparent 1px),linear-gradient(to bottom,rgba(148,163,184,.25) 1px,transparent 1px)', '12px 12px'],
  ['dots', 'Points', 'radial-gradient(rgba(148,163,184,.4) 1px,transparent 1px),radial-gradient(ellipse at 50% 0%,rgba(var(--amb-rgb),.28),transparent 70%)', '10px 10px,100% 100%'],
];
const UI_ITEM_COLORS = [['accent', 'Assortie à l’accent', 'var(--acc)'], ['amber', 'Ambre', '#fbbf24'], ['sky', 'Bleu', '#38bdf8'],
  ['violet', 'Violet', '#a78bfa'], ['emerald', 'Émeraude', '#34d399'], ['cyan', 'Turquoise', '#22d3ee'],
  ['rose', 'Corail', '#fb7185'], ['slate', 'Ardoise', '#94a3b8']];
const UI_PROGRESS = [['aucun', 'Sobre', 'Dégradé simple aux couleurs du thème, sans animation.'],
  ['shimmer', 'Reflet glissant', 'Un éclat lumineux doux qui parcourt la barre.'],
  ['pulse', 'Pointe lumineuse', 'Une lueur qui respire au bout de la progression.'],
  ['rayures', 'Rayures animées', 'Fines bandes obliques qui avancent en continu.'],
  ['flux', 'Dégradé fluide', 'Les couleurs du thème qui ondulent doucement.'],
  ['neon', 'Reflet + pointe', 'Reflet glissant et pointe lumineuse combinés.']];
const uiPick = (list, id, fallback) => (list.some(([k]) => k === id) ? id : fallback);
let bgPresetId = uiPick(UI_BG_PRESETS, store.get('bgPreset'), 'none');
let loginBgPresetId = store.get('loginBgPreset') === 'meme' ? 'meme' : uiPick(UI_BG_PRESETS, store.get('loginBgPreset'), 'meme');
// Couche de dégradé derrière l'application et derrière la page de connexion (masquée si une image de fond est choisie).
function paintPreset(host, id) {
  let layer = host.querySelector(':scope > .preset');
  const p = UI_BG_PRESETS.find(([k]) => k === id);
  if (!p || id === 'none') { layer?.remove(); return; }
  if (!layer) { layer = document.createElement('div'); layer.className = 'preset'; layer.setAttribute('aria-hidden', 'true'); host.prepend(layer); }
  layer.style.backgroundImage = p[2]; layer.style.backgroundSize = p[3];
}
function syncPresets() {
  const app = document.querySelector('#backdrop'), space = document.querySelector('#space');
  if (app) paintPreset(app, bgPresetId);
  if (space) paintPreset(space, loginBgPresetId === 'meme' ? bgPresetId : loginBgPresetId);
}
function applyBgPreset(id) { bgPresetId = uiPick(UI_BG_PRESETS, id, 'none'); store.set('bgPreset', bgPresetId); syncPresets(); return bgPresetId; }
function applyLoginBgPreset(id) { loginBgPresetId = id === 'meme' ? 'meme' : uiPick(UI_BG_PRESETS, id, 'meme'); store.set('loginBgPreset', loginBgPresetId); syncPresets(); return loginBgPresetId; }
function applySurface(id) {
  id = uiPick(UI_SURFACES, id, 'default');
  document.documentElement.dataset.surface = id; store.set('surface', id);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--s0').trim() || (isLightMode() ? '#f4f5f8' : '#09090b'));
  if (typeof tabs !== 'undefined') for (const t of tabs) if (t.term) t.term.options.theme = termTheme();
  return id;
}
function applyItemColor(id) { id = uiPick(UI_ITEM_COLORS, id, 'accent'); document.documentElement.dataset.itemColor = id; store.set('itemColor', id); return id; }
function applyProgress(id) { id = uiPick(UI_PROGRESS, id, 'shimmer'); document.documentElement.dataset.progress = id; store.set('progress', id); return id; }
const surfaceNow = () => document.documentElement.dataset.surface || 'default';
const itemColorNow = () => document.documentElement.dataset.itemColor || 'accent';
const progressNow = () => document.documentElement.dataset.progress || 'shimmer';
applySurface(store.get('surface', 'default')); applyItemColor(store.get('itemColor', 'accent')); applyProgress(store.get('progress', 'shimmer'));
syncPresets();

// Pastilles + aperçu miniature de l'application dans la couleur choisie
function themePicker(root, onPick) {
  const sw = $('.swatches', root);
  sw.setAttribute('role', 'radiogroup'); sw.setAttribute('aria-label', 'Couleur du thème');
  sw.replaceChildren(...THEMES.map(([id, label]) => {
    const dot = el('span', { className: 'sw-dot' }, icon('check'));
    dot.dataset.accent = id;
    const b = el('button', { type: 'button', className: 'swatch', onclick: () => onPick(applyTheme(id)) }, dot, el('span', { textContent: label }));
    b.dataset.id = id; b.setAttribute('role', 'radio');
    return b;
  }));
  sw.onkeydown = e => {
    const dir = { ArrowRight: 1, ArrowDown: 2, ArrowLeft: -1, ArrowUp: -2 }[e.key];
    if (!dir) return;
    e.preventDefault();
    const i = THEMES.findIndex(([k]) => k === currentTheme()), n = THEMES.length;
    const b = sw.children[(i + dir + n) % n]; b.click(); b.focus();
  };
  const host = (name, on) => el('div', { className: 'tp-host' + (on ? ' on' : '') }, el('span', { className: 'dot' }), el('span', { textContent: name }));
  const line = w => el('span', { className: 'tp-line', style: `width:${w}%` });
  const mark = el('span', { className: 'mark' }); mark.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-mark"/></svg>';
  $('.tp-slot', root).replaceChildren(el('div', { className: 'tpreview', ariaHidden: 'true' },
    el('div', { className: 'tp-side' }, el('div', { className: 'tp-brand' }, mark, 'CometSSH'),
      host('nas', true), host('pihole'), host('vps'), line(70), line(48)),
    el('div', { className: 'tp-main' },
      el('div', { className: 'tp-tabs' }, el('span', { className: 'tp-tab on' }, icon('terminal'), 'nas'), el('span', { className: 'tp-tab' }, icon('folder'), 'Fichiers')),
      el('div', { className: 'tp-term' },
        el('p', {}, el('span', { className: 'tp-acc', textContent: 'admin@nas' }), el('span', { className: 'tp-dim', textContent: ':~$ ' }), 'uptime'),
        el('p', { className: 'tp-dim', textContent: ' 10:42 up 37 days, load 0.08' }),
        el('p', {}, el('span', { className: 'tp-acc', textContent: 'admin@nas' }), el('span', { className: 'tp-dim', textContent: ':~$ ' }), el('span', { className: 'tp-cur' }))),
      el('div', { className: 'tp-foot' }, el('span', { className: 'tp-btn ghost', textContent: 'Annuler' }), el('span', { className: 'tp-btn', textContent: 'Connexion' })))));
  applyTheme(currentTheme());
}
async function saveTheme(id) {
  try { await api('/api/settings', 'PUT', { theme: id }); return true; } catch (err) { toast(err.message, 'error'); return false; }
}

