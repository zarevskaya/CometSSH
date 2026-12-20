/* ---------- Notifications ---------- */
const TOAST_ICON = { info: 'info', ok: 'check', error: 'alert' };
function toast(text, kind = 'info', { sticky = false, progress = false } = {}) {
  const label = el('span', { className: 'tt', textContent: text }), fill = el('i');
  const node = el('div', { className: 'toast ' + kind, role: kind === 'error' ? 'alert' : 'status' },
    icon(TOAST_ICON[kind]), label, iconBtn('x', 'Fermer', () => close(), 'sm'),
    progress && el('div', { className: 'bar' }, fill));
  $('#toasts').append(node);
  let timer;
  const arm = ms => { clearTimeout(timer); timer = setTimeout(close, ms); };
  function close() { clearTimeout(timer); node.classList.add('out'); setTimeout(() => node.remove(), 220); }
  if (!sticky) arm(kind === 'error' ? 6500 : 3500);
  return {
    progress: v => { fill.style.width = (v * 100).toFixed(1) + '%'; },
    done(text2, kind2 = 'ok') {
      label.textContent = text2; node.className = 'toast ' + kind2;
      node.firstChild.replaceWith(icon(TOAST_ICON[kind2])); node.querySelector('.bar')?.remove();
      arm(kind2 === 'error' ? 6500 : 3000);
    },
    close,
  };
}

/* ---------- Menus déroulants ---------- */
let menuEl = null;
const closeMenu = () => { const m = menuEl; menuEl = null; if (m) { m.onClose?.(); m.remove(); } };
// menu(bouton, éléments) s'ouvre sous le bouton ; menu(null, éléments, { x, y }) s'ouvre au point cliqué.
function menu(anchor, items, at = null, onClose = null) {
  if (anchor && menuEl?.anchor === anchor) return closeMenu();
  closeMenu();
  const list = items.filter(Boolean).filter((it, i, a) => it !== '-' || (i > 0 && i < a.length - 1 && a[i - 1] !== '-'));
  const m = menuEl = el('div', { className: 'menu', role: 'menu' }, list.map(it => it === '-' ? el('hr') :
    el('button', { type: 'button', className: 'mi' + (it.danger ? ' danger' : ''), role: 'menuitem',
      onclick: () => { closeMenu(); it.run(); } }, icon(it.icon), el('span', { textContent: it.label }), it.hint && el('span', { className: 'mh', textContent: it.hint }))));
  m.anchor = anchor; m.onClose = onClose;
  document.body.append(m);
  const w = m.offsetWidth, h = m.offsetHeight;
  let left, top;
  if (at) {
    left = at.x + 2 + w > innerWidth - 8 ? at.x - w - 2 : at.x + 2;
    top = at.y + 2 + h > innerHeight - 8 ? innerHeight - h - 8 : at.y + 2;
  } else {
    const r = anchor.getBoundingClientRect();
    left = Math.min(r.right - w, innerWidth - w - 8);
    top = r.bottom + 6 + h > innerHeight ? r.top - h - 6 : r.bottom + 6;
  }
  m.style.left = Math.max(8, left) + 'px'; m.style.top = Math.max(8, top) + 'px';
  m.querySelector('button').focus({ preventScroll: true });
  m.onkeydown = e => {
    const bs = [...m.querySelectorAll('button')], i = bs.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length].focus();
    }
    if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); anchor?.focus(); }
    if (e.key === 'Tab') closeMenu();
  };
}
document.addEventListener('pointerdown', e => {
  if (menuEl && !menuEl.contains(e.target) && !menuEl.anchor?.contains(e.target)) closeMenu();
});
// Clic droit sur ordinateur, appui long sur mobile (iOS ne déclenche pas « contextmenu »).
// handler(cible, x, y) renvoie true s'il a ouvert un menu ; sinon le menu natif reste disponible.
function onContext(node, handler) {
  let timer = 0, start = null, touching = false, fired = 0, suppress = 0;
  node.addEventListener('contextmenu', e => {
    clearTimeout(timer);
    if (Date.now() - fired < 800) return e.preventDefault();
    if (handler(e.target, e.clientX, e.clientY)) { e.preventDefault(); if (touching) suppress = Date.now(); }
  });
  node.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return clearTimeout(timer);
    const p = e.touches[0]; start = { x: p.clientX, y: p.clientY, target: e.target }; touching = true;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (handler(start.target, start.x, start.y)) { fired = suppress = Date.now(); navigator.vibrate?.(8); }
    }, 500);
  }, { passive: true });
  node.addEventListener('touchmove', e => {
    const p = e.touches[0];
    if (start && Math.hypot(p.clientX - start.x, p.clientY - start.y) > 10) clearTimeout(timer);
  }, { passive: true });
  node.addEventListener('touchend', e => {
    clearTimeout(timer); touching = false;
    if (Date.now() - suppress < 1000) e.preventDefault();   // pas de clic sur l'élément après l'appui long
  });
  node.addEventListener('touchcancel', () => { clearTimeout(timer); touching = false; });
}
addEventListener('resize', closeMenu);
$('#hosts').addEventListener('scroll', closeMenu, { passive: true });

/* Modales avec champs mot de passe : ouvertes par .show() (hors « top layer » natif) avec un fond dédié,
   pour ne pas déclencher l'alerte de sécurité du menu en ligne Bitwarden (qui utilise aussi le top layer). */
function openModal(d) {
  d.classList.add('no-top-layer');
  let scrim = $('#modalScrim');
  if (!scrim) { scrim = el('div', { id: 'modalScrim' }); document.body.append(scrim); }
  scrim.hidden = false;
  if (!d.open) d.show();
  d.addEventListener('close', () => {
    if (!document.querySelector('dialog.no-top-layer[open]')) scrim.hidden = true;
  }, { once: true });
}

/* ---------- Fenêtre de question ---------- */
// ask({ title }) → true ou null ; ask({ title, value }) → texte saisi ou null.
function ask({ title, detail = '', value = null, ok = 'OK', danger = false, info = false }) {
  return new Promise(resolve => {
    const d = $('#askDialog'), input = $('#askInput'), okBtn = $('#askOk');
    $('#askText').textContent = title; $('#askDetail').textContent = detail;
    okBtn.textContent = ok; okBtn.className = 'btn ' + (danger ? 'danger' : 'primary');
    $('#askBody').hidden = value === null; input.value = value ?? '';
    $('#askDialog [data-close]').hidden = info;
    d.returnValue = '';
    d.onclose = () => resolve(d.returnValue !== 'ok' ? null : value === null ? true : input.value.trim() || null);
    d.showModal();
    if (value !== null) { input.focus(); input.select(); } else okBtn.focus();
  });
}

