/* ---------- Écrans : connexion, assistant, application ---------- */
let loginMode = 'password';
/* HTTP sans chiffrement, depuis une autre machine (sur la machine elle-même, rien ne passe sur le réseau) : avant la connexion
   ou l'installation, un écran explique les risques et la personne choisit de continuer (retenu 30 jours sur ce navigateur).
   Fortement déconseillé hors environnement de test, mais pas bloqué : choix de l'utilisateur. */
const HTTP_RISK_KEY = 'cometssh-http-risques', HTTP_RISK_DAYS = 30;
function unsafeHttp() { return location.protocol === 'http:' && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname); }
function httpRiskAccepted() {
  try { const t = +localStorage.getItem(HTTP_RISK_KEY); return t > 0 && Date.now() - t < HTTP_RISK_DAYS * 864e5; } catch { return false; }
}
let gateNext = null;            // écran à afficher après l'avertissement
function httpGate(next) {
  gateNext = next;
  for (const id of ['#app', '#login', '#wizard']) $(id).hidden = true;
  $('#space').hidden = false; $('#backdrop').hidden = true; sky.start();
  $('#httpGateFoot').hidden = next === 'app';
  $('#httpGateGo').textContent = next === 'app' ? 'Fermer' : 'Je comprends les risques, continuer en HTTP';
  $('#httpGate').hidden = false; $('#httpGateGo').focus();
}
$('#httpGateGo').onclick = () => {
  if (gateNext !== 'app') try { localStorage.setItem(HTTP_RISK_KEY, String(Date.now())); } catch {}
  $('#httpGate').hidden = true; show(gateNext || 'login');
};
$('#httpBtn').hidden = !unsafeHttp();
$('#httpBtn').onclick = () => httpGate('app');
function show(screen) {
  if ((screen === 'login' || screen === 'wizard') && unsafeHttp() && !httpRiskAccepted()) return httpGate(screen);
  currentScreen = screen;
  syncEffectiveAccent();
  $('#httpGate').hidden = true;
  $('#app').hidden = screen !== 'app'; $('#login').hidden = screen !== 'login'; $('#wizard').hidden = screen !== 'wizard';
  $('#space').hidden = screen === 'app'; $('#backdrop').hidden = screen !== 'app';
  if (screen === 'app') sky.stop(); else sky.start();
  if (screen === 'login') {
    const f = $('#login'), account = loginMode === 'account';
    $('#loginOtp').hidden = true; $('#loginPw').hidden = false; f.elements.password.required = true;
    $('#loginUser').hidden = !account; f.elements.username.required = account;
    const pkBtn = $('#loginPasskeyBtn');
    if (pkBtn) pkBtn.hidden = !(typeof passkeysAvailable !== 'undefined' && passkeysAvailable && typeof passkeySupported === 'function' && passkeySupported());
    setTimeout(() => (account && !f.elements.username.value ? f.elements.username : f.elements.password).focus(), 50);
  }
}
function sessionLost() {
  if (!$('#app').hidden) toast('Votre session a expiré ou a été fermée. Reconnectez-vous.', 'error');
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  show('login');
}
/* Inactivité : le serveur ne voit que les requêtes et la frappe dans les terminaux. Lire un fichier ou parcourir
   l'interface compte aussi : on le lui signale au plus une fois par minute. Sans action pendant la durée réglée,
   on vérifie la session pour afficher la connexion au lieu de laisser l'écran ouvert. */
const activity = (() => {
  let last = Date.now(), told = Date.now(), idle = 30;
  const mark = () => { last = Date.now(); };
  for (const ev of ['keydown', 'pointerdown', 'wheel', 'touchstart']) addEventListener(ev, mark, { passive: true, capture: true });
  setInterval(() => {
    if ($('#app').hidden) return;
    const now = Date.now();
    if (last > told && now - told >= 60000) { told = now; api('/api/me').catch(() => {}); }
    else if (idle && now - last >= idle * 60000) fetch('/api/status?passive=1').then(r => r.json()).then(st => { if (st && st.loggedIn === false) sessionLost(); }).catch(() => {});
  }, 30000);
  return { setIdle: n => { idle = n; }, told: () => { told = Date.now(); } };
})();
async function load() {
  const [list, me] = await Promise.all([api('/api/hosts'), api('/api/me')]);
  hosts = list; groupsCfg = me.groups || []; openDefault = me.openDefault || 'term'; leaveMode = me.leave || 'keep'; reopenTabs = me.reopen === true; $('#whoami').textContent = me.user || ''; activity.setIdle(me.idle);
  applyFond({ img: me.fond || null });
  if ('fondConnexion' in me) applyLoginFond({ img: me.fondConnexion || null });
  show('app'); render();
  restoreLayout();
  loadCommands().catch(() => {});   // commandes enregistrées : palette (Ctrl K) et bouton du terminal
}

