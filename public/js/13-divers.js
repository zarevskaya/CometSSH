/* ---------- Divers ---------- */
/* Panneaux : tableau de bord, journal et paramètres s'affichent à la place des terminaux (qui continuent de tourner
   dessous), à droite de la liste des serveurs. La barre d'onglets reste : un clic sur un onglet y ramène. */
const PAGE_NAV = { statsDialog: '#statsBtn', logDialog: '#journal', settingsDialog: '#settingsBtn' };
function openPage(d) {
  closeDrawer();
  for (const p of document.querySelectorAll('dialog.page[open]')) if (p !== d) p.close();
  if (!d.open) d.show();
  syncPages();
}
function closePages() { for (const p of document.querySelectorAll('dialog.page[open]')) p.close(); }
function syncPages() {
  const openDialog = document.querySelector('dialog.page[open]');
  $('main').classList.toggle('paged', !!openDialog);
  for (const [id, sel] of Object.entries(PAGE_NAV)) {
    const on = openDialog?.id === id;
    $(sel).classList.toggle('on', on);
    if (on) $(sel).setAttribute('aria-current', 'page'); else $(sel).removeAttribute('aria-current');
  }
}
for (const id of Object.keys(PAGE_NAV)) $('#' + id).addEventListener('close', () => {
  syncPages();
  if (!document.querySelector('dialog.page[open]')) requestAnimationFrame(() => current?.onShow?.());
});
const modalOpen = () => document.querySelector('dialog[open]:not(.page)');
const closeDrawer = () => document.body.classList.remove('drawer');
$('#menu').onclick = () => document.body.classList.toggle('drawer');
$('#scrim').onclick = closeDrawer;
function setSideCollapsed(on) {
  document.body.classList.toggle('side-collapsed', !!on);
  store.set('sideCollapsed', !!on);
  requestAnimationFrame(() => { if (typeof layoutPanes === 'function') { layoutPanes(); refit(); } });
}
if (store.get('sideCollapsed', false)) document.body.classList.add('side-collapsed');
$('#sideCollapse').onclick = () => setSideCollapsed(true);
$('#sideExpand').onclick = () => setSideCollapsed(false);
async function logout() { forgetLayout(); await api('/api/logout', 'POST', {}).catch(() => {}); location.reload(); }
$('#logout').onclick = logout;
$('#journal').onclick = showLog;
$('#statsBtn').onclick = () => openStats();
$('#settingsBtn').onclick = () => openSettings();
$('#search').oninput = render;
$('#search').onkeydown = e => { if (e.key === 'Escape') { e.target.value = ''; render(); e.target.blur(); } };
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
for (const id of ['#palette', '#askDialog', '#moveDialog'])
  $(id).addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.close(); });

document.addEventListener('keydown', e => {
  const inTerm = e.target.closest?.('.xterm'), typing = /^(INPUT|TEXTAREA)$/.test(e.target.tagName);
  const topModal = [...document.querySelectorAll('dialog.no-top-layer[open]')].at(-1);
  if (e.key === 'Escape' && !e.defaultPrevented && topModal) { e.preventDefault(); topModal.close(); }
  else if (e.key === 'Escape' && !e.defaultPrevented && document.querySelector('dialog.page[open]') && !modalOpen() && !inTerm
    && !e.target.closest?.('.CodeMirror, #search, .menu')) { e.preventDefault(); closePages(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !inTerm) { e.preventDefault(); openPalette(); }
  else if ((e.ctrlKey || e.metaKey) && e.key === ',' && !$('#app').hidden) { e.preventDefault(); openSettings(); }
  else if (e.ctrlKey && e.altKey && /^Arrow(Left|Right|Up|Down)$/.test(e.key) && !$('#app').hidden && !modalOpen()) {
    e.preventDefault(); (e.shiftKey ? moveTab : cycleTab)(/Left|Up/.test(e.key) ? -1 : 1, /Left|Right/.test(e.key) ? 'sub' : 'host');
  }
  // Ctrl+F (Cmd+F) sur l'explorateur affiché : sa recherche plutôt que celle du navigateur (qui ne voit pas les sous-dossiers).
  else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f' && !e.defaultPrevented && current?.kind === 'files'
    && !$('#app').hidden && !modalOpen() && !document.querySelector('dialog.page[open]') && !e.target.closest?.('.CodeMirror, .xterm')) {
    e.preventDefault(); current.openSearch?.();
  }
  else if (e.key === '/' && !typing && !inTerm && !$('#app').hidden && !modalOpen()) {
    e.preventDefault();
    if (document.body.classList.contains('side-collapsed')) setSideCollapsed(false);
    document.body.classList.add('drawer');
    $('#search').focus();
  }
});

function otpStep(on) {
  const f = $('#login');
  $('#loginOtp').hidden = !on; $('#loginPw').hidden = on; $('#loginUser').hidden = on || loginMode !== 'account';
  const pkBtn = $('#loginPasskeyBtn');
  if (pkBtn) pkBtn.hidden = on || !(typeof passkeysAvailable !== 'undefined' && passkeysAvailable && typeof passkeySupported === 'function' && passkeySupported());
  f.elements.otp.value = ''; f.elements.password.required = !on;
  $('#loginBtn').firstChild.textContent = on ? 'Vérifier ' : 'Se connecter ';
  setTimeout(() => (on ? f.elements.otp : f.elements.password).focus(), 30);
}
// Code TOTP « 123 456 », code de secours « ABCD-EFGH » : on formate au fil de la saisie.
function formatOtp(e) {
  const raw = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  // 6 chiffres : « 000 000 » ; sinon code de secours, par groupes de 4 (16 caractères, ou 8 pour les anciens codes).
  e.target.value = /^\d{0,6}$/.test(raw) ? raw.replace(/^(\d{3})(\d)/, '$1 $2') : raw.slice(0, 16).match(/.{1,4}/g).join('-');
}
$('#login').elements.otp.oninput = e => {
  formatOtp(e);
  if (/^\d{3} \d{3}$/.test(e.target.value)) $('#login').requestSubmit();   // 6 chiffres : validation automatique
};
$('#loginBackBtn').onclick = () => { $('#loginError').textContent = ''; otpStep(false); };
$('#login').onsubmit = async e => {
  e.preventDefault();
  const f = e.target, b = $('#loginBtn'), withOtp = !$('#loginOtp').hidden;
  if (b.disabled) return;
  busy(b, true); $('#loginError').textContent = '';
  try {
    const r = await api('/api/login', 'POST', { username: f.elements.username.value.trim(), password: f.elements.password.value,
      ...(withOtp && { otp: f.elements.otp.value }) });
    f.elements.password.value = ''; otpStep(false); await load();
    // Compte verrouillé pour les nouveaux appareils (vous entrez car cet appareil est connu) : à débloquer si c'est vous.
    if (r?.locked) toast(`Compte verrouillé pour les nouveaux appareils après ${r.locked.n} essais ratés. Paramètres › Sécurité pour le débloquer.`, 'error', { sticky: true });
  }
  catch (err) {
    if (err.message === 'Installation à terminer') return location.reload();
    if (err.data?.otp && !withOtp) { busy(b, false); return otpStep(true); }   // mot de passe bon : on demande le code
    $('#loginError').textContent = err.message;
    const card = $('.login-card'); card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
    if (withOtp) { f.elements.otp.value = ''; f.elements.otp.focus(); }
    else f.elements.password.select();
  }
  busy(b, false);
};


