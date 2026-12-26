// RULES (identifiant, mot de passe) est fourni par le serveur en tête de /app.js : voir src/assets.js.
/* ---------- Outils ---------- */
const $ = (s, root = document) => root.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  // aria-*, data-* et autres noms à tiret : de vrais attributs (Object.assign n'en créerait que des propriétés JS).
  for (const [k, v] of Object.entries(props)) if (k.includes('-')) { if (v != null && v !== false) e.setAttribute(k, v); } else e[k] = v;
  e.append(...kids.flat().filter(k => k != null && k !== false));
  return e;
}
function icon(name) {
  const s = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use');
  s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true');
  u.setAttribute('href', '#i-' + name); s.append(u);
  return s;
}
function iconBtn(name, label, onclick, cls = '') {
  const b = el('button', { type: 'button', className: ('ib ' + cls).trim(), title: label, onclick }, icon(name));
  b.setAttribute('aria-label', label);
  return b;
}
const button = (ico, label, onclick, cls = '') => el('button', { type: 'button', className: ('btn ' + cls).trim(), onclick }, ico && icon(ico), label);
const busy = (b, on) => { b.classList.toggle('busy', on); b.disabled = on; };
const store = {
  // Préfixe « bastion. » gardé (ancien nom de l'application) : les préférences déjà enregistrées restent valables.
  get(k, d) { try { return JSON.parse(localStorage.getItem('bastion.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('bastion.' + k, JSON.stringify(v)); } catch {} },
};
/* Animations : l'appareil peut demander de les réduire (prefers-reduced-motion : accessibilité, souvent aussi l'économiseur
   de batterie sur Android). CometSSH suit ce choix, sauf « Toujours » ou « Désactivées » choisi sur cet appareil
   (Paramètres › Apparence), gardé dans le navigateur : il vaut dès la page de connexion. */
const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
const antiCoil = () => store.get('antiCoil', false) === true;
const motionMode = () => { const v = store.get('motion', 'auto'); return v === 'always' || v === 'off' ? v : 'auto'; };
const motionAlways = () => !antiCoil() && motionMode() === 'always';
const motionOff = () => antiCoil() || motionMode() === 'off';
const reducedMotion = () => motionOff() || (motionQuery.matches && !motionAlways());
function applyMotionClass() {
  const root = document.documentElement;
  root.classList.toggle('anti-coil', antiCoil());
  root.classList.toggle('motion-always', motionAlways());
  root.classList.toggle('motion-off', motionOff());
}
applyMotionClass();
function setMotion(v) {
  store.set('motion', v === 'always' || v === 'off' ? v : 'auto');
  applyMotionClass();
  dispatchEvent(new Event('motionchange'));
}
function setAntiCoil(on) {
  const v = !!on;
  store.set('antiCoil', v);
  applyMotionClass();
  if (typeof tabs !== 'undefined') for (const t of tabs) if (t.term) {
    t.term.options.cursorBlink = !v;
    if (typeof termTheme === 'function') t.term.options.theme = termTheme();
  }
  dispatchEvent(new Event('motionchange'));
  return v;
}
// Met en pause les animations CSS et canvas quand l'onglet est caché ou la fenêtre inactive (évite la charge GPU continue).
let pageFocused = document.hasFocus();
function syncPageIdle() {
  document.documentElement.classList.toggle('page-idle', document.hidden || !pageFocused);
  dispatchEvent(new Event('pageidlechange'));
}
addEventListener('blur', () => { pageFocused = false; syncPageIdle(); });
addEventListener('focus', () => { pageFocused = true; syncPageIdle(); });
document.addEventListener('visibilitychange', syncPageIdle);
syncPageIdle();
const sub = h => `${h.username}@${h.address}${h.port !== 22 ? ':' + h.port : ''}`;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

let hosts = [];
const tabs = [];

async function api(url, method = 'GET', body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  // 401 sans message = plus de session. Avec un message, c'est un refus précis (mot de passe actuel, code 2FA…) : la session reste ouverte.
  if (r.status === 401 && !data.error) sessionLost();
  if (!r.ok) throw Object.assign(new Error(data.error || 'Erreur ' + r.status), { status: r.status, data });
  return data;
}

/* Règles du compte, communes à l'assistant et aux paramètres */
const USERNAME_RE = new RegExp(RULES.username);
const PW_SHORT = `Le mot de passe doit faire au moins ${RULES.passwordMin} caractères.`;
const pwScore = pw => !pw ? 0 : pw.length < RULES.passwordMin ? 1
  : Math.min(4, 1 + (pw.length >= RULES.passwordMin + 4) + (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) + (/\d/.test(pw) && /[^\w]/.test(pw)));
const PW_LABELS = ['', `Trop court · ${RULES.passwordMin} caractères minimum`, 'Correct', 'Solide', 'Excellent'];
// Vérifie identifiant et mot de passe avant envoi ; renvoie le message d'erreur, ou '' si tout va bien.
function accountError(username, password, confirm) {
  if (username !== undefined && !USERNAME_RE.test(username.trim())) return RULES.usernameHelp + '.';
  if (password.length < RULES.passwordMin) return PW_SHORT;
  if (password !== confirm) return 'Les deux mots de passe ne correspondent pas.';
  return '';
}

