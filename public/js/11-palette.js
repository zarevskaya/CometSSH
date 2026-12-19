/* ---------- Palette de commandes ---------- */
let palItems = [], palIndex = 0;
function paletteItems(q) {
  const items = hosts.flatMap(h => [
    { section: 'Serveurs', icon: 'terminal', label: h.name, sub: 'Terminal · ' + sub(h), run: () => open(h), key: `${h.address} ${h.group} ${h.username} terminal ssh` },
    { section: 'Serveurs', icon: 'folder', label: h.name, sub: 'Fichiers · ' + sub(h), run: () => openFiles(h), key: `${h.address} ${h.group} ${h.username} fichiers sftp` },
  ]);
  if (current?.openSearch) items.push({ section: 'Actions', icon: 'search', label: current.kind === 'files' ? 'Rechercher dans les fichiers' : 'Rechercher dans le terminal',
    sub: current.label, run: () => current.openSearch(), key: 'chercher trouver filtrer find' });
  // Commandes enregistrées : tapées dans le terminal actif ; sans terminal, lancées sur plusieurs serveurs.
  for (const c of savedCmds) items.push(current?.typeText
    ? { section: 'Commandes', icon: 'command', label: c.name, sub: 'Taper dans le terminal · ' + c.cmd, run: () => current.typeText(c.cmd), key: 'commande ' + c.cmd }
    : { section: 'Commandes', icon: 'command', label: c.name, sub: 'Lancer sur plusieurs serveurs · ' + c.cmd, run: () => { cmdFocus = c.id; openSettings('commands'); }, key: 'commande ' + c.cmd });
  items.push({ section: 'Commandes', icon: 'settings', label: savedCmds.length ? 'Gérer les commandes enregistrées' : 'Enregistrer une commande', run: () => openSettings('commands'), key: 'commande ajouter enregistrer' });
  items.push(
    { section: 'Actions', icon: 'plus', label: 'Ajouter un serveur', run: () => editHost(), key: 'nouveau créer' },
    { section: 'Actions', icon: 'chart', label: 'Tableau de bord', run: () => openStats(), key: 'statistiques stats cpu ram mémoire sécurité attaques force brute scan' },
    { section: 'Actions', icon: 'activity', label: 'Journal d’activité', run: showLog, key: 'log historique' },
    { section: 'Actions', icon: 'settings', label: 'Paramètres', run: () => openSettings(), key: 'réglages préférences options' },
    { section: 'Actions', icon: 'palette', label: 'Changer la couleur du thème', run: () => openSettings('appearance'), key: 'apparence thème couleur accent' },
    { section: 'Actions', icon: 'logout', label: 'Se déconnecter', run: logout, key: 'déconnexion quitter' });
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter(it => words.every(w => `${it.label} ${it.key}`.toLowerCase().includes(w)));
}
function renderPalette() {
  palItems = paletteItems($('#palInput').value);
  palIndex = Math.min(palIndex, Math.max(0, palItems.length - 1));
  let section = '';
  $('#palList').replaceChildren(...(palItems.length ? palItems.flatMap((it, i) => {
    const b = el('button', { type: 'button', className: 'pal-item', onclick: () => runPalette(i),
      onpointermove: () => { if (palIndex !== i) { palIndex = i; markPalette(false); } } },
      el('span', { className: 'qicon sm' }, icon(it.icon)), el('span', { className: 'pl', textContent: it.label }),
      it.sub && el('span', { className: 'sub', textContent: it.sub }));
    b.setAttribute('role', 'option');
    const out = it.section !== section ? [el('div', { className: 'pal-sec', textContent: it.section }), b] : [b];
    section = it.section;
    return out;
  }) : [el('p', { className: 'pal-none', textContent: 'Aucun résultat' })]));
  markPalette(true);
}
function markPalette(scroll) {
  const items = $('#palList').querySelectorAll('.pal-item');
  items.forEach((b, i) => b.setAttribute('aria-selected', i === palIndex));
  if (scroll) items[palIndex]?.scrollIntoView({ block: 'nearest' });
}
function runPalette(i) { const it = palItems[i]; if (!it) return; $('#palette').close(); it.run(); }
function openPalette(prefill = '') {
  const d = $('#palette');
  if ($('#app').hidden) return;
  if (d.open) return d.close();
  if (modalOpen()) return;
  $('#palInput').value = typeof prefill === 'string' ? prefill : ''; palIndex = 0; renderPalette();
  d.showModal(); $('#palInput').focus();
}
$('#palInput').oninput = () => { palIndex = 0; renderPalette(); };
$('#palInput').onkeydown = e => {
  const n = palItems.length;
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n) {
    e.preventDefault(); palIndex = (palIndex + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; markPalette(true);
  }
  if (e.key === 'Enter') { e.preventDefault(); runPalette(palIndex); }
};
$('#paletteBtn').onclick = $('#paletteHint').onclick = openPalette;

/* ---------- Journal ---------- */
const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
function ago(iso) {
  const s = (new Date(iso) - Date.now()) / 1000, a = Math.abs(s);
  return a < 60 ? 'à l’instant' : a < 3600 ? rtf.format(Math.round(s / 60), 'minute')
    : a < 86400 ? rtf.format(Math.round(s / 3600), 'hour') : rtf.format(Math.round(s / 86400), 'day');
}
const logIcon = a => /échec|échoué|refusé|bloquée|non autorisé|empreinte changée|non envoyée|coupées/.test(a) ? ['alert', 'bad'] : /notification/.test(a) ? ['bell', ''] : /^sftp/.test(a) ? ['folder', ''] : /session/.test(a) ? ['terminal', '']
  : /test/.test(a) ? ['plug', ''] : /empreinte/.test(a) ? ['shield', ''] : /serveur/.test(a) ? ['server', ''] : ['lock', ''];
async function showLog() {
  const box = $('#log');
  box.replaceChildren(...Array.from({ length: 6 }, () => el('div', { className: 'logitem skel' },
    el('span', { className: 'logicon shim' }), el('span', {}, el('span', { className: 'shim', style: 'display:block;height:9px;width:' + (40 + Math.random() * 40 | 0) + '%' })), el('span'))));
  closeDrawer();
  openPage($('#logDialog'));
  try {
    const log = await api('/api/log');
    box.replaceChildren(...(log.length ? log.map((l, i) => {
      const [ic, cls] = logIcon(l.action);
      const item = el('div', { className: 'logitem ' + cls },
        el('span', { className: 'logicon' }, icon(ic)),
        el('div', { className: 'hl' }, el('span', { className: 'logt' }, cap(l.action), l.host && el('b', { textContent: ' · ' + l.host })),
          el('span', { className: 'logm', textContent: l.ip })),
        el('time', { textContent: ago(l.at), title: new Date(l.at).toLocaleString('fr'), dateTime: l.at }));
      item.style.animationDelay = Math.min(i, 12) * 18 + 'ms';
      return item;
    }) : [el('p', { className: 'side-empty', textContent: 'Aucun évènement pour l’instant.' })]));
  } catch (err) { box.replaceChildren(el('p', { className: 'error', textContent: err.message })); }
}

