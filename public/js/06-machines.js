/* ---------- Barre latérale ---------- */
const collapsed = new Set(store.get('collapsed', []));
function touch(h) { store.set('recent', [h.id, ...store.get('recent', []).filter(id => id !== h.id)].slice(0, 12)); }

/* Clic sur une machine : ce qu'elle ouvre (réglage propre à la machine, sinon le réglage général).
   Si la machine a déjà des onglets ouverts, on y retourne simplement. */
const OPEN_LABELS = { term: 'Terminal', files: 'Fichiers', both: 'Terminal et fichiers', split: 'Terminal et fichiers côte à côte' };
let openDefault = 'term';
let leaveMode = 'keep', reopenTabs = false;       // Paramètres › Connexions : en quittant, à l'ouverture suivante
const openModeOf = h => h.open || openDefault;
const isRdpHost = h => h?.kind === 'rdp';
const isVncHost = h => h?.kind === 'vnc';
function openHost(h) {
  const g = groups.get(h.id);
  if (g && groupTabs(g).length) return select(g.last || groupTabs(g)[0]);
  if (isRdpHost(h)) return openRdp(h);
  if (isVncHost(h)) return openVnc(h);
  const mode = openModeOf(h);
  if (mode === 'files') return openFiles(h);
  open(h);
  if (mode === 'term') return;
  const term = current, grp = groups.get(h.id);
  if (mode === 'split') grp.split = { a: term, b: null, ratio: .5 };
  openFiles(h);
  select(term);                                              // le terminal reçoit le clavier
}
async function wakeHost(h) {
  if (!h?.mac) return;
  try {
    const r = await api(`/api/hosts/${encodeURIComponent(h.id)}/wol`, 'POST', {});
    toast(`Paquet Wake-on-LAN envoyé à ${h.name} (${r.mac})`, 'ok');
  } catch (err) {
    toast(err.message || 'Échec de l’envoi Wake-on-LAN', 'error');
  }
}
function hostMenu(h) {
  const wolItem = h.mac ? [{ icon: 'bolt', label: 'Allumer (Wake-on-LAN)', run: () => wakeHost(h) }] : [];
  if (isRdpHost(h)) return [
    { icon: 'monitor', label: 'Ouvrir le bureau (IronRDP)', run: () => openRdp(h) },
    ...wolItem,
    '-',
    { icon: 'edit', label: 'Modifier', run: () => editRdp(h) },
    { icon: 'paint', label: 'Apparence…', run: () => { lookTarget = h.id; openSettings('groups'); } },
    { icon: 'trash', label: 'Supprimer', danger: true, run: () => deleteHost(h) },
  ];
  if (isVncHost(h)) return [
    { icon: 'tv', label: 'Ouvrir le bureau (VNC)', run: () => openVnc(h) },
    ...wolItem,
    '-',
    { icon: 'edit', label: 'Modifier', run: () => editVnc(h) },
    { icon: 'paint', label: 'Apparence…', run: () => { lookTarget = h.id; openSettings('groups'); } },
    { icon: 'trash', label: 'Supprimer', danger: true, run: () => deleteHost(h) },
  ];
  return [
    { icon: 'terminal', label: 'Ouvrir un terminal', run: () => open(h) },
    { icon: 'folder', label: 'Parcourir les fichiers', run: () => openFiles(h) },
    ...wolItem,
    '-',
    { icon: 'edit', label: 'Modifier', run: () => editHost(h) },
    { icon: 'paint', label: 'Apparence…', run: () => { lookTarget = h.id; openSettings('groups'); } },
    { icon: 'trash', label: 'Supprimer', danger: true, run: () => deleteHost(h) },
  ];
}
/* Ligne d'un serveur : avatar (point d'état), nom, mode de connexion (clé, mot de passe, à compléter) et adresse.
   Sous l'adresse, de petits boutons toujours là : terminal (SSH), fichiers (SFTP) et « Modifier ».
   Celui qu'ouvre aussi un clic sur la ligne est marqué d'un point. Clic droit / appui long : toutes les actions. */
function initials(name) {
  const parts = String(name).split(/[\s._-]+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] || '?')[0]).toUpperCase();
}
function hueOf(s) { let x = 0; for (const c of String(s)) x = (x * 31 + c.codePointAt(0)) >>> 0; return x % 360; }
/* Apparence choisie dans Paramètres › Organisation (LOOK vient du serveur, voir src/look.js) :
   une icône ou des lettres, sur une couleur ; par défaut, les initiales sur une teinte tirée du nom. */
const LOOK_GROUPS = [
  ['Serveurs et réseau', ['server', 'hdd', 'database', 'cloud', 'router', 'network', 'cpu', 'cube', 'shield', 'globe']],
  ['Appareils', ['monitor', 'laptop', 'board', 'phone', 'printer', 'camera']],
  ['Maison et multimédia', ['home', 'bulb', 'tv', 'film', 'music', 'game', 'thermo']],
  ['Services', ['terminal', 'brackets', 'git', 'mail', 'lock', 'archive', 'download', 'flask', 'rocket', 'bolt', 'chart', 'bot', 'star', 'heart']],
];
const LOOK_NAMES = { server: 'Serveur', hdd: 'NAS, stockage', database: 'Base de données', cloud: 'Cloud', router: 'Routeur, box', network: 'Réseau',
  cpu: 'Processeur', cube: 'Conteneur', shield: 'Pare-feu, sécurité', globe: 'Site web', monitor: 'Ordinateur', laptop: 'Portable',
  board: 'Carte (Raspberry Pi…)', phone: 'Téléphone', printer: 'Imprimante', camera: 'Caméra', home: 'Maison', bulb: 'Domotique',
  tv: 'Multimédia', film: 'Films', music: 'Musique', game: 'Jeux', thermo: 'Capteurs', terminal: 'Terminal', brackets: 'Développement',
  git: 'Git', mail: 'Messagerie', lock: 'Coffre, mots de passe', archive: 'Sauvegardes', download: 'Téléchargements', flask: 'Tests',
  rocket: 'Production', bolt: 'Énergie, onduleur', chart: 'Supervision', bot: 'Automatisation', star: 'Favori', heart: 'Perso' };
/* Groupes (Paramètres › Organisation) : un dossier coloré ou une icône, et l'ordre de la liste. Un groupe utilisé par un
   serveur mais jamais réglé garde un dossier gris. */
let groupsCfg = [];
const groupCfg = name => groupsCfg.find(g => g.name === name);
const groupRank = g => { if (!g) return -1; const i = groupsCfg.findIndex(x => x.name === g); return i < 0 ? 1e4 : i; };
const byGroup = (a, b) => groupRank(a.group) - groupRank(b.group) || a.group.localeCompare(b.group, 'fr') || a.name.localeCompare(b.name, 'fr', { numeric: true });
const FOLDER = {
  back: 'M2.5 6.5A2.5 2.5 0 0 1 5 4h4.1l2 2.2H19a2.5 2.5 0 0 1 2.5 2.5v8.8A2.5 2.5 0 0 1 19 20H5a2.5 2.5 0 0 1-2.5-2.5z',
  front: 'M2.5 10a1.5 1.5 0 0 1 1.5-1.5h16a1.5 1.5 0 0 1 1.5 1.5v7.5A2.5 2.5 0 0 1 19 20H5a2.5 2.5 0 0 1-2.5-2.5z',
  open: 'M4.7 10.3A1.6 1.6 0 0 1 6.2 9.3h15.2a1 1 0 0 1 .96 1.27l-2.15 7.6A2.5 2.5 0 0 1 17.8 20H5a2.5 2.5 0 0 1-2.5-2.5z',
};
function groupBadge(name, { open = false, look = groupCfg(name)?.look, cls = 'gb' } = {}) {
  const b = el('span', { className: cls });
  b.setAttribute('aria-hidden', 'true');
  const c = LOOK.colors.find(x => x[0] === look?.color);
  if (look?.kind === 'icon') { b.classList.add('ic'); b.append(icon(look.icon)); }
  else {
    b.classList.add('fold'); if (!look) b.classList.add('plain');
    b.innerHTML = `<svg viewBox="0 0 24 24"><path class="fb" d="${FOLDER.back}"/><path class="ff" d="${open ? FOLDER.open : FOLDER.front}"/></svg>`;
  }
  b.style.setProperty('--h', c ? c[2] : look ? hueOf(name) : 215);
  b.style.setProperty('--s', c ? c[3] : look ? 1 : .18);
  return b;
}
function lookOf(h) {
  const l = h.look || {}, c = LOOK.colors.find(x => x[0] === l.color);
  // Sans couleur choisie pour ce serveur : suit la couleur d'icônes générale (Apparence), y compris « Assortie à l'accent ».
  return { icon: l.icon || null, text: l.text || initials(h.name), hue: c ? c[2] : `var(--item-h,${hueOf(h.name)})`, sat: c ? c[3] : 'var(--item-s,1)', customColor: !!c };
}
function avatar(h, cls = 'av', look = lookOf(h)) {
  const a = el('span', { className: cls }, look.icon ? icon(look.icon) : el('b', { textContent: look.text }));
  a.style.setProperty('--h', look.hue); a.style.setProperty('--s', look.sat);
  a.dataset.av = h.id;
  if (!look.customColor) a.dataset.avAuto = '1';
  return a;
}
function tabColorOf(h) {
  const c = LOOK.colors.find(x => x[0] === h?.look?.color);
  return { hue: c ? c[2] : hueOf(h?.name || ''), sat: c ? c[3] : 1 };
}
// Après un changement d'apparence : onglets, cartes et paramètres suivent (la barre latérale est redessinée par render).
function refreshAvatars(h) {
  for (const a of document.querySelectorAll(`[data-av="${h.id}"]`)) {
    const n = avatar(h, a.className);
    n.append(...[...a.children].filter(c => c.classList.contains('dot')));
    a.replaceWith(n);
  }
  if (typeof refreshGroups === 'function') refreshGroups();
}
let lookTarget = null;   // serveur dont l'apparence s'ouvre en arrivant dans Paramètres › Organisation
function authBadge(h) {
  if (isRdpHost(h)) {
    const label = 'Bureau distant IronRDP';
    const b = el('span', { className: 'au key', title: label }, icon('monitor'));
    b.setAttribute('aria-label', label); b.setAttribute('role', 'img');
    return b;
  }
  if (isVncHost(h)) {
    const label = 'Bureau distant VNC';
    const b = el('span', { className: 'au key', title: label }, icon('tv'));
    b.setAttribute('aria-label', label); b.setAttribute('role', 'img');
    return b;
  }
  const [ico, cls, label] = h.hasAppKey ? ['keygen', 'key', 'Connexion par la clé CometSSH'] : h.hasKey ? ['key', 'key', h.hasPassword ? 'Connexion par clé SSH (mot de passe aussi enregistré)' : 'Connexion par clé SSH']
    : h.hasPassword ? ['password', 'pw', 'Connexion par mot de passe'] : ['alert', 'none', 'Identifiants à compléter : ouvrez « Modifier »'];
  const b = el('span', { className: 'au ' + cls, title: label }, icon(ico));
  b.setAttribute('aria-label', label); b.setAttribute('role', 'img');
  if (!h.hasSudoPassword) return b;
  const sudoTag = el('span', { className: 'au-sudo', title: 'Mot de passe sudo enregistré', textContent: 'sudo' });
  sudoTag.setAttribute('aria-label', 'Mot de passe sudo enregistré');
  return [b, sudoTag];
}
function hostRow(h) {
  const mode = openModeOf(h);
  const rdpOnly = isRdpHost(h);
  const vncOnly = isVncHost(h);
  const quick = (ico, short, label, run, def) => {
    const b = iconBtn(ico, `${label} · ${h.name}${def ? ' · aussi au clic sur la ligne' : ''}`, run, 'hq' + (def ? ' def' : ''));
    b.setAttribute('aria-label', `${label} de ${h.name}`);
    b.append(el('span', { className: 'ql', textContent: short }));
    return b;
  };
  const av = avatar(h);
  av.append(el('span', { className: 'dot' }));
  const row = el('div', { className: 'host' },
    el('button', { type: 'button', className: 'open', title: rdpOnly ? `${h.name} : ouvrir le bureau (IronRDP)` : vncOnly ? `${h.name} : ouvrir le bureau (VNC)` : `${h.name} : ${OPEN_LABELS[openModeOf(h)].toLowerCase()}`, onclick: () => openHost(h) },
      av,
      el('span', { className: 'hl' }, el('span', { className: 'hn', textContent: h.name }),
        el('span', { className: 'hs' }, authBadge(h), el('span', { className: 'ha', textContent: sub(h) })))),
    el('div', { className: 'hacts', role: 'group', 'aria-label': 'Actions pour ' + h.name },
      ...(rdpOnly
        ? [quick('monitor', 'RDP', 'Bureau distant (IronRDP)', () => openRdp(h), true),
           ...(h.mac ? [iconBtn('bolt', `Allumer ${h.name} (Wake-on-LAN)`, () => wakeHost(h), 'hq')] : []),
           iconBtn('edit', 'Modifier ' + h.name, () => editRdp(h), 'hq hedit')]
        : vncOnly
        ? [quick('tv', 'VNC', 'Bureau distant (VNC)', () => openVnc(h), true),
           ...(h.mac ? [iconBtn('bolt', `Allumer ${h.name} (Wake-on-LAN)`, () => wakeHost(h), 'hq')] : []),
           iconBtn('edit', 'Modifier ' + h.name, () => editVnc(h), 'hq hedit')]
        : [quick('terminal', 'SSH', 'Terminal (SSH)', () => open(h), mode !== 'files'),
           quick('folder', 'SFTP', 'Fichiers (SFTP)', () => openFiles(h), mode !== 'term'),
           ...(h.mac ? [iconBtn('bolt', `Allumer ${h.name} (Wake-on-LAN)`, () => wakeHost(h), 'hq')] : []),
           iconBtn('edit', 'Modifier ' + h.name, () => editHost(h), 'hq hedit')])));
  row.dataset.host = h.id;
  return row;
}
// Serveur de l'onglet actif et serveurs ouverts : repérés dans la liste.
function markHosts() {
  for (const r of document.querySelectorAll('#hosts .host')) {
    r.classList.toggle('cur', r.dataset.host === current?.hostId);
    r.classList.toggle('opened', groups.has(r.dataset.host));
  }
}
onContext($('#hosts'), (target, x, y) => {
  const row = target.closest('.host'), h = row && hosts.find(s => s.id === row.dataset.host);
  if (!h) return false;
  row.classList.add('ctx');
  menu(null, hostMenu(h), { x, y }, () => row.classList.remove('ctx'));
  return true;
});
function render() {
  const q = $('#search').value.toLowerCase().trim();
  const list = hosts.filter(h => `${h.name} ${h.address} ${h.group} ${h.username}`.toLowerCase().includes(q))
    .sort(byGroup);
  const hostsByGroup = new Map();
  for (const h of list) hostsByGroup.set(h.group, [...(hostsByGroup.get(h.group) || []), h]);
  const nav = $('#hosts');
  if (!hosts.length) nav.replaceChildren(el('div', { className: 'side-empty' },
    el('p', { textContent: 'Aucun serveur pour l’instant.' }), button('plus', 'Ajouter un serveur', () => editHost(), 'sm primary')));
  else if (!list.length) nav.replaceChildren(el('p', { className: 'side-empty', textContent: `Aucun serveur ne correspond à « ${q} ».` }));
  else nav.replaceChildren(...[...hostsByGroup].flatMap(([g, hs]) => {
    if (!g) return hs.map(hostRow);
    const isOpen = !!q || !collapsed.has(g);
    const head = el('button', { type: 'button', className: 'ghead', onclick: () => {
      collapsed.has(g) ? collapsed.delete(g) : collapsed.add(g);
      store.set('collapsed', [...collapsed]); render();
    } }, icon('chevron'), groupBadge(g, { open: isOpen }), el('span', { className: 'gname', textContent: g }), el('span', { className: 'n', textContent: hs.length }));
    head.setAttribute('aria-expanded', isOpen);
    return [head, ...(isOpen ? hs.map(hostRow) : [])];
  }));
  $('#hostCount').textContent = hosts.length || '';
  $('#groupList').replaceChildren(...[...new Set([...groupsCfg.map(g => g.name), ...hosts.map(h => h.group).filter(Boolean)])].map(g => el('option', { value: g })));
  renderQuick();
  refreshDots();
}
function refreshDots() {
  for (const node of document.querySelectorAll('[data-host]')) {
    const ts = tabs.filter(t => (t.kind === 'term' || t.kind === 'rdp' || t.kind === 'vnc') && t.hostId === node.dataset.host);
    node.dataset.state = ts.some(t => t.state === 'on') ? 'on' : ts.some(t => t.state === 'wait') ? 'wait' : '';
  }
  markHosts();
  refreshGroups();
}
$('#hostDelete').onclick = async () => {
  const h = editing;
  if (!h) return;
  $('#hostDialog').close();
  await deleteHost(h);
};
async function deleteHost(h) {
  if (!await ask({ title: `Supprimer ${h.name} ?`, detail: 'Le serveur et ses identifiants enregistrés seront effacés de CometSSH.', ok: 'Supprimer', danger: true })) return;
  try { await api('/api/hosts/' + h.id, 'DELETE'); toast(`${h.name} supprimé`, 'ok'); load(); }
  catch (err) { toast(err.message, 'error'); }
}

/* ---------- Accueil ---------- */
function renderQuick() {
  const box = $('#quick'), recent = store.get('recent', []);
  const rank = h => { const i = recent.indexOf(h.id); return i < 0 ? 99 : i; };
  $('#emptyTitle').textContent = hosts.length ? 'Où voulez-vous aller ?' : 'Bienvenue sur CometSSH';
  $('#emptyText').textContent = hosts.length ? 'Ouvrez un terminal ou parcourez les fichiers d’un serveur.'
    : 'Ajoutez un premier serveur pour vous y connecter en un clic, depuis n’importe quel navigateur.';
  if (!hosts.length) {
    return box.replaceChildren(el('button', { type: 'button', className: 'qcard add', onclick: () => editHost() },
      el('span', { className: 'qicon' }, icon('plus')),
      el('span', { className: 'hl' }, el('span', { className: 'hn', textContent: 'Ajouter un serveur' }),
        el('span', { className: 'hs', textContent: 'adresse, utilisateur, mot de passe ou clé' }))));
  }
  box.replaceChildren(...[...hosts].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'fr')).slice(0, 6).map((h, i) => {
    const card = el('div', { className: 'qcard' },
      el('div', { className: 'qtop' }, avatar(h, 'av qav'),
        el('span', { className: 'hl' }, el('span', { className: 'hn', textContent: h.name }), el('span', { className: 'hs', textContent: sub(h) })),
        el('span', { className: 'dot' })),
      el('div', { className: 'qacts' }, ...(isRdpHost(h)
        ? [button('monitor', 'RDP', () => openRdp(h), 'sm')]
        : [button('terminal', 'Terminal', () => open(h), 'sm'), button('folder', 'Fichiers', () => openFiles(h), 'sm')])));
    card.style.setProperty('--d', i * 45 + 'ms');
    card.dataset.host = h.id;
    return card;
  }));
}
$('#quick').addEventListener('pointermove', e => {
  for (const c of $('#quick').children) {
    const r = c.getBoundingClientRect();
    c.style.setProperty('--mx', e.clientX - r.left + 'px'); c.style.setProperty('--my', e.clientY - r.top + 'px');
  }
});

/* ---------- Formulaire de machine : partie commune à la fenêtre et à l'assistant ----------
   Choix mot de passe / clé, test de connexion, empreinte vérifiée gardée tant que la cible ne change pas. */
/* Formulaire de machine commun (fenêtre et assistant).
   Test automatique : dès que tout le nécessaire est rempli (adresse, port, utilisateur, mot de passe ou clé),
   la connexion est testée et le résultat affiché sous le formulaire. Pour ne pas multiplier les échecs
   d'authentification sur le serveur (fail2ban…), le test part quand un champ est quitté, quand une clé collée
   est complète ou quand on change de mode, jamais à chaque frappe, et jamais deux fois pour les mêmes valeurs.
   opts.data() : valeurs à envoyer (avec l'id en modification) ; opts.stored() : machine en cours de modification. */
// Mêmes règles que le serveur (src/ssh.js) : les identifiants enregistrés ne valent que pour cette adresse, ce port et cet utilisateur.
/* Clé CometSSH (src/appkey.js) : la partie publique et la commande qui l'installe, chargées une fois puis gardées. */
let appKeyCache = null;
function loadAppKey(fresh = false) {
  if (fresh || !appKeyCache) appKeyCache = api('/api/appkey').catch(err => { appKeyCache = null; throw err; });
  return appKeyCache;
}
// Commande à copier, dans un cadre avec son bouton « Copier ».
const appKeyCmd = k => el('div', { className: 'secret ak-cmd' }, el('code', { textContent: k.command }),
  iconBtn('copy', 'Copier la commande', () => copyText(k.command, 'Commande copiée'), 'sm'));
/* Panneau du formulaire : quoi faire, sur quel serveur, avec quel utilisateur.
   En option (bloc replié) : CometSSH installe la clé lui-même avec le mot de passe du serveur, utilisé une seule fois.
   install(motDePasse) est fourni par le formulaire ; savedPw : un mot de passe est déjà enregistré pour cette cible. */
function appKeyPanel(box, user, { install, savedPw = false } = {}) {
  const who = el('strong', { className: 'ak-user' });
  const setUser = u => { who.textContent = String(u || '').trim() || 'l’utilisateur choisi ci-dessus'; };
  setUser(user);
  box.replaceChildren(el('p', { className: 'help', textContent: 'Chargement de la clé…' }));
  loadAppKey().then(k => box.replaceChildren(...[
    el('p', { className: 'ak-lead' }, 'Rien à copier depuis votre ordinateur : CometSSH a sa propre clé. Une seule fois, connectez-vous à ce serveur en tant que ', who,
      ' (avec votre terminal habituel, ou ici avec le mot de passe) et collez cette commande :'),
    appKeyCmd(k),
    el('small', { className: 'help', textContent: 'Elle ajoute seulement la partie publique de la clé dans ~/.ssh/authorized_keys ; la partie privée ne quitte jamais CometSSH. Pour retirer l’accès à ce serveur, effacez-y la ligne qui finit par « cometssh ».' }),
    install && autoInstall(install, savedPw),
  ].filter(Boolean)),
  err => box.replaceChildren(el('p', { className: 'error', textContent: err.message })));
  return setUser;
}
// Option repliée : pas d'attribut name sur le champ, pour que ce mot de passe ne parte jamais avec le formulaire.
function autoInstall(install, savedPw) {
  const pw = el('input', { type: 'password', autocomplete: 'off', placeholder: savedPw ? 'Mot de passe enregistré · laisser vide pour l’utiliser' : 'Mot de passe du serveur', 'aria-label': 'Mot de passe du serveur' });
  const go = el('button', { type: 'button', className: 'btn sm' }, icon('keygen'), el('span', { textContent: 'Installer la clé' }));
  go.onclick = async () => {
    busy(go, true);
    const ok = await install(pw.value);
    busy(go, false);
    if (ok) { pw.value = ''; box.open = false; }
  };
  pw.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } };   // pas d'enregistrement du serveur par Entrée
  const box = el('details', { className: 'ak-auto' },
    el('summary', { textContent: 'Ou laisser CometSSH l’installer, avec le mot de passe du serveur' }),
    el('div', { className: 'ak-auto-body' },
      el('div', { className: 'ak-auto-row' }, pw, go),
      el('small', { className: 'help', textContent: 'Facultatif. CometSSH se connecte une fois avec ce mot de passe, lance la commande ci-dessus, puis vérifie que la clé fonctionne. Le mot de passe n’est pas enregistré.' })));
  return box;
}
const sameTarget = (h, address, port, username) => !!h && h.address.toLowerCase() === address.toLowerCase() && h.port === port && h.username === String(username || '').trim();
function hostFormKit(formEl, noteEl, { data = null, stored = () => null } = {}) {
  let tested = null, lastSig = null, seq = 0, keyTimer = null, pwTimer = null, hintTimer = null, typedPw = null, busyTest = false;   // typedPw : mot de passe validé (champ quitté ou frappe arrêtée)
  const values = () => Object.fromEntries(new FormData(formEl));
  const formNow = () => (data || values)();
  const auth = () => formEl.querySelector('[data-auth][aria-pressed=true]').dataset.auth;
  const targetOf = d => `${String(d.address).trim()}:${Number(d.port || 22)}:${String(d.username).trim()}`;
  let setAppUser = null;   // met à jour le nom d'utilisateur dans le panneau « Clé CometSSH »
  function setAuth(mode) {
    for (const b of formEl.querySelectorAll('[data-auth]')) b.setAttribute('aria-pressed', b.dataset.auth === mode);
    for (const x of formEl.querySelectorAll('[data-fields]')) {
      const hide = x.dataset.fields !== mode;
      x.hidden = hide;
      for (const inp of x.querySelectorAll('input, textarea')) inp.disabled = hide;
    }
    const h = stored(), clrPw = formEl.querySelector('#clearPassword');
    if (clrPw) clrPw.hidden = !h?.hasPassword || mode === 'app';
    if (mode === 'app') {
      const d = formNow();
      setAppUser = appKeyPanel(formEl.querySelector('[data-fields=app]'), d.username,
        { install: installKey, savedPw: !!(h?.hasPassword && sameTarget(h, String(d.address || '').trim(), Number(d.port || 22), d.username)) });
    }
  }
  /* Résultat (réussi ou échoué) : bouton « Retester » dans le cadre, pour relancer avec les mêmes valeurs
     (le test automatique ne le fait jamais, par exemple après une correction côté serveur). */
  function note(kind, text, action = kind === 'ok' || kind === 'error' ? 'Retester' : null) {
    noteEl.hidden = !text; noteEl.className = 'note ' + kind;
    noteEl.replaceChildren(...[
      kind === 'wait' ? el('span', { className: 'spin' }) : icon(kind === 'ok' ? 'check' : kind === 'idle' ? 'info' : 'alert'),
      el('span', { className: 'nt', textContent: text }),
      action && el('button', { type: 'button', className: 'btn sm ghost note-act', onclick: () => test(formNow()) }, icon('refresh'), el('span', { textContent: action })),
    ].filter(Boolean));
  }
  // En modification, sans rien changer : proposer de tester avec les identifiants enregistrés.
  function offerTest() { if (ready(formNow())) note('idle', 'Identifiants enregistrés.', 'Tester la connexion'); }
  function reset() { tested = null; lastSig = null; typedPw = null; busyTest = false; seq++; clearTimeout(pwTimer); clearTimeout(keyTimer); clearTimeout(hintTimer); note('', ''); }
  formEl.querySelector('.seg').addEventListener('click', e => {
    const b = e.target.closest('[data-auth]'); if (!b) return;
    setAuth(b.dataset.auth); if (!auto()) hint();
  });
  formEl.addEventListener('input', e => {
    if (!e.target.name) return;                                     // champ hors formulaire (mot de passe d'installation de la clé)
    if (tested && tested.target !== targetOf(values())) { tested = null; note('', ''); }
    if (e.target.name === 'username' && auth() === 'app') setAppUser?.(e.target.value);
    // Clé collée : on teste dès qu'elle est complète (le collage est d'un seul coup, pas de frappe partielle).
    if (e.target.name === 'key') { clearTimeout(keyTimer); if (keyComplete(e.target.value)) keyTimer = setTimeout(auto, 400); }
    // Mot de passe : testé quand la frappe s'arrête 1,5 s (ou quand on quitte le champ).
    if (e.target.name === 'password') { clearTimeout(pwTimer); pwTimer = setTimeout(() => { typedPw = e.target.value; auto(); }, 1500); }
    hint();
  });
  formEl.addEventListener('change', e => {
    if (!e.target.name) return;
    if (e.target.name === 'password') { clearTimeout(pwTimer); typedPw = e.target.value; }
    if (e.target.name !== 'name' && e.target.name !== 'group' && e.target.name !== 'sudoPassword' && e.target.name !== 'clearSudoPassword') auto();
  });

  const keyComplete = k => /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(k) && /-----END [A-Z ]*PRIVATE KEY-----\s*$/.test(k);
  const validAddress = a => {
    if (!/^[\w.:%\-\[\]]+$/.test(a) || /[.:]$/.test(a)) return false;
    if (/^[\d.]+$/.test(a)) { const p = a.split('.'); return p.length === 4 && p.every(n => n !== '' && +n <= 255); }   // IPv4 entière
    return true;
  };
  // Tout le nécessaire est-il là pour tenter une connexion ?
  function ready(d) {
    const address = String(d.address || '').trim(), port = Number(d.port || 22);
    if (!validAddress(address) || !String(d.username || '').trim() || !Number.isInteger(port) || port < 1 || port > 65535) return false;
    const h = stored(), same = sameTarget(h, address, port, d.username);   // identifiants enregistrés réutilisables
    if (auth() === 'app') return true;                                    // rien à saisir : la clé est chez CometSSH
    if (auth() === 'key') return keyComplete(String(d.key || '')) || (!d.key && !!(same && h.hasKey));
    return d.password ? d.password === typedPw : !!(same && h.hasPassword);   // jamais un mot de passe en cours de frappe
  }
  const sigOf = d => JSON.stringify([targetOf(d), auth(), auth() === 'key' ? [d.key, d.passphrase] : auth() === 'app' ? '' : d.password]);
  const body = d => ({ ...d, name: String(d.name || '').trim() || String(d.address).trim(),
    ...(auth() === 'app' ? { password: '', key: '', passphrase: '', appKey: true } : auth() === 'key' ? { password: '' } : { key: '', passphrase: '' }) });

  // Ce qui manque encore pour le test automatique, affiché dès qu'on a commencé à remplir.
  function missing(d) {
    const m = [], address = String(d.address || '').trim(), port = Number(d.port || 22);
    if (!address) m.push('l’adresse'); else if (!validAddress(address)) m.push('une adresse complète');
    if (!Number.isInteger(port) || port < 1 || port > 65535) m.push('un port valide');
    if (!String(d.username || '').trim()) m.push('l’utilisateur');
    const h = stored(), same = sameTarget(h, address, port, d.username);
    if (auth() === 'app') { /* rien à saisir */ }
    else if (auth() === 'key') { if (!keyComplete(String(d.key || '')) && !(same && h.hasKey && !d.key)) m.push(d.key ? 'une clé complète (jusqu’à la ligne END)' : 'la clé privée'); }
    else if (!d.password && !(same && h.hasPassword)) m.push('le mot de passe');
    return m;
  }
  function hint() {
    if (busyTest || formEl.closest('dialog')?.open === false) return;
    const d = formNow();
    if (tested && tested.target === targetOf(d) && sigOf(d) === lastSig) return;          // résultat encore valable
    if (sigOf(d) === lastSig && !noteEl.hidden) return;                                     // résultat (échec) affiché pour ces valeurs
    const started = ['address', 'username', 'password', 'key'].some(k => String(d[k] || '').trim());
    const m = missing(d);
    if (!started) return note('', '');
    // Clé CometSSH : pas de test automatique, la commande n'est peut-être pas encore lancée sur le serveur (échecs inutiles, fail2ban…).
    if (auth() === 'app') return note('idle', m.length ? `Il manque ${m.join(', ').replace(/, ([^,]*)$/, ' et $1')}.` : 'Une fois la commande lancée sur le serveur, testez la connexion.', m.length ? null : 'Tester la connexion');
    if (m.length) return note('idle', `Test de connexion automatique dès que tout est rempli. Il manque ${m.join(', ').replace(/, ([^,]*)$/, ' et $1')}.`);
    if (auth() === 'password' && d.password !== typedPw) note('idle', 'Test de connexion dans un instant…');
  }
  function show(r, d, prefix = '') {
    if (r.unconfirmed) return note('error', `${prefix}Empreinte du serveur pas encore confirmée (${r.fp}) : par sécurité, le mot de passe enregistré n’a pas été envoyé. Cliquez sur « Vérifier l’empreinte » ci-dessous.`);
    if (r.ok) {
      tested = { target: targetOf(d), fp: r.fp };
      note('ok', `${prefix}Connexion réussie. Empreinte ${r.fp}` + (r.known ? ', identique à celle enregistrée.' : ' : elle sera enregistrée avec le serveur.'));
    } else note('error', `${prefix}Échec : ${r.error}` + (r.fp ? ` (empreinte présentée : ${r.fp})` : ''));
  }
  function auto() {
    if (formEl.closest('dialog')?.open === false) return false;       // fenêtre fermée entre-temps
    const d = formNow();
    if (auth() === 'app' || !ready(d) || sigOf(d) === lastSig) return false;
    lastSig = sigOf(d); const my = ++seq; busyTest = true; clearTimeout(hintTimer);
    note('wait', `Test de connexion à ${String(d.address).trim()}…`);
    (async () => {
      let r;
      try { r = await api('/api/test', 'POST', body(d)); } catch (err) { r = { ok: false, error: err.message }; }
      if (my !== seq) return;
      busyTest = false;
      if (sigOf(formNow()) !== lastSig) return hint();               // valeurs changées entre-temps : résultat périmé
      show(r, d);
    })();
    return true;
  }
  async function test(d) {
    clearTimeout(keyTimer); clearTimeout(pwTimer); tested = null; busyTest = false; const my = ++seq;
    if (!String(d.address || '').trim() || !String(d.username || '').trim()) return note('error', 'Adresse et utilisateur requis pour tester.');
    lastSig = sigOf(d); if (d.password) typedPw = d.password;
    note('wait', `Test de connexion à ${String(d.address).trim()}…`);
    try { const r = await api('/api/test', 'POST', body(d)); if (my === seq) show(r, d); }
    catch (err) { if (my === seq) note('error', err.message); }
  }
  // Installation de la clé CometSSH par CometSSH (option du panneau) : réussie, elle vaut test de connexion.
  async function installKey(password) {
    clearTimeout(keyTimer); clearTimeout(pwTimer); tested = null; busyTest = true; const my = ++seq;
    const d = formNow();
    if (!ready(d)) { busyTest = false; note('error', 'Remplissez d’abord l’adresse, le port et l’utilisateur.'); return false; }
    note('wait', `Installation de la clé sur ${String(d.address).trim()}…`);
    let r;
    try { r = await api('/api/appkey/install', 'POST', { ...body(d), password }); } catch (err) { r = { ok: false, error: err.message }; }
    if (my !== seq) return false;
    busyTest = false;
    if (!r.ok) { note('error', `Installation impossible : ${r.error}` + (r.fp ? ` (empreinte présentée : ${r.fp})` : '')); return false; }
    lastSig = sigOf(d);
    tested = { target: targetOf(d), fp: r.fp };
    note('ok', `Clé installée, connexion réussie. Empreinte ${r.fp}` + (r.known ? ', identique à celle enregistrée.' : ' : elle sera enregistrée avec le serveur.'));
    return true;
  }
  // Empreinte à joindre à l'enregistrement : seulement si le test portait sur cette même cible.
  const fpFor = d => tested?.target === targetOf(d) ? tested.fp : undefined;
  const wasTested = d => !!fpFor(d);
  return { values, auth, setAuth, note, reset, test, offerTest, fpFor, wasTested, payload: body };
}

/* ---------- Fenêtre « Nouveau serveur » / « Modifier » ---------- */
const form = $('#hostForm'), field = k => form.elements[k];
// Débloque sudoPassword uniquement sur interaction directe : empêche le remplissage automatique navigateur / Bitwarden.
field('sudoPassword').addEventListener('pointerdown', e => { e.currentTarget.readOnly = false; });
field('sudoPassword').addEventListener('focus', e => { e.currentTarget.readOnly = false; });
let editing = null;
const hostKit = hostFormKit(form, $('#testResult'), { data: () => formData(), stored: () => editing });
const formData = () => ({ ...hostKit.values(), ...(editing && { id: editing.id }) });

function editHost(h = null) {
  editing = h;
  form.reset(); hostKit.reset();
  $('#hostTitle').textContent = h ? 'Modifier ' + h.name : 'Nouveau serveur';
  $('#hostDelete').hidden = !h;
  if (h) for (const k of ['name', 'group', 'address', 'port', 'username', 'mac', 'wolBroadcast']) if (h[k] != null) field(k).value = h[k];
  field('password').placeholder = h?.hasPassword ? 'Enregistré · laisser vide pour le conserver' : 'Mot de passe';
  field('key').placeholder = h?.hasKey ? 'Clé enregistrée · laisser vide pour la conserver' : '-----BEGIN OPENSSH PRIVATE KEY-----';
  const sudoIn = field('sudoPassword');
  sudoIn.readOnly = true;
  sudoIn.placeholder = h?.hasSudoPassword ? 'Enregistré · laisser vide pour le conserver' : 'Pour le collage sur demande (sudo, su…)';
  $('#sudoSummary').textContent = h?.hasSudoPassword ? 'Mot de passe sudo enregistré (cliquez pour modifier ou supprimer)' : 'Mot de passe sudo différent (facultatif)';
  $('#sudoBox').open = !!h?.hasSudoPassword;
  $('#wolSummary').textContent = h?.mac ? `Wake-on-LAN (${h.mac})` : 'Wake-on-LAN (facultatif)';
  $('#wolBox').open = !!h?.mac;
  $('#clearPassword').hidden = !h?.hasPassword;
  $('#clearKey').hidden = !h?.hasKey;
  $('#clearSudoPassword').hidden = !h?.hasSudoPassword;
  hostKit.setAuth(h?.hasAppKey ? 'app' : h?.hasKey ? 'key' : 'password');
  $('#hostError').textContent = '';
  showFp();
  if (h) hostKit.offerTest();
  closeDrawer();
  openModal($('#hostDialog'));
  field('name').focus();
}
function showFp() {
  $('#fpBox').hidden = !editing;
  $('#fpText').textContent = editing?.fp || 'Pas encore confirmée : tant qu’elle ne l’est pas, CometSSH n’envoie pas les identifiants enregistrés. Vérifiez-la ci-contre.';
}
$('#add').onclick = e => {
  const items = [{ icon: 'terminal', label: 'Serveur SSH', run: () => editHost() }];
  if (typeof rdpAvailable !== 'undefined' && rdpAvailable) items.push({ icon: 'monitor', label: 'Bureau RDP (IronRDP)', run: () => editRdp() });
  items.push({ icon: 'tv', label: 'Bureau VNC', run: () => editVnc() });
  menu(e.currentTarget, items);
};
let editingRdp = null;
const rdpForm = $('#rdpForm');
const rdpField = k => rdpForm.elements[k];
function editRdp(h = null) {
  editingRdp = h;
  rdpForm.reset();
  $('#rdpTitle').textContent = h ? 'Modifier ' + h.name : 'Nouveau bureau RDP';
  $('#rdpDelete').hidden = !h;
  if (h) {
    rdpField('name').value = h.name || '';
    rdpField('group').value = h.group || '';
    rdpField('address').value = h.address || '';
  }
  rdpField('port').value = h?.port || 3389;
  rdpField('username').value = h?.username || '';
  rdpField('domain').value = h?.domain || '';
  rdpField('mac').value = h?.mac || '';
  rdpField('wolBroadcast').value = h?.wolBroadcast || '';
  $('#rdpWolSummary').textContent = h?.mac ? `Wake-on-LAN (${h.mac})` : 'Wake-on-LAN (facultatif)';
  $('#rdpWolBox').open = !!h?.mac;
  rdpField('rdpPassword').placeholder = h?.hasRdpPassword ? 'Enregistré · laisser vide pour le conserver' : 'Facultatif (connexion en 1 clic si renseigné)';
  $('#clearRdpOnlyPassword').hidden = !h?.hasRdpPassword;
  $('#rdpError').textContent = '';
  closeDrawer();
  openModal($('#rdpDialog'));
  rdpField('name').focus();
}
$('#rdpDelete').onclick = async () => {
  const h = editingRdp;
  if (!h) return;
  $('#rdpDialog').close();
  await deleteHost(h);
};
rdpForm.onsubmit = async e => {
  e.preventDefault();
  const b = $('#rdpSave');
  const data = {
    kind: 'rdp',
    name: rdpField('name').value.trim(),
    group: rdpField('group').value.trim(),
    address: rdpField('address').value.trim(),
    port: Number(rdpField('port').value) || 3389,
    username: rdpField('username').value.trim(),
    domain: rdpField('domain').value.trim(),
    mac: rdpField('mac').value.trim(),
    wolBroadcast: rdpField('wolBroadcast').value.trim(),
  };
  if (rdpField('rdpPassword').value) data.rdpPassword = rdpField('rdpPassword').value;
  if (rdpField('clearRdpPassword').checked) data.clearRdpPassword = true;
  busy(b, true);
  try {
    await api(editingRdp ? '/api/hosts/' + editingRdp.id : '/api/hosts', editingRdp ? 'PUT' : 'POST', data);
    $('#rdpDialog').close();
    toast(editingRdp ? `${data.name} mis à jour` : `${data.name} ajouté`, 'ok');
    load();
  } catch (err) { $('#rdpError').textContent = err.message; }
  busy(b, false);
};
let editingVnc = null;
const vncForm = $('#vncForm');
const vncField = k => vncForm.elements[k];
function editVnc(h = null) {
  editingVnc = h;
  vncForm.reset();
  $('#vncTitle').textContent = h ? 'Modifier ' + h.name : 'Nouveau bureau VNC';
  $('#vncDelete').hidden = !h;
  if (h) {
    vncField('name').value = h.name || '';
    vncField('group').value = h.group || '';
    vncField('address').value = h.address || '';
  }
  vncField('port').value = h?.port || 5900;
  vncField('username').value = h?.username || '';
  vncField('mac').value = h?.mac || '';
  vncField('wolBroadcast').value = h?.wolBroadcast || '';
  $('#vncWolSummary').textContent = h?.mac ? `Wake-on-LAN (${h.mac})` : 'Wake-on-LAN (facultatif)';
  $('#vncWolBox').open = !!h?.mac;
  vncField('vncPassword').placeholder = h?.hasVncPassword ? 'Enregistré · laisser vide pour le conserver' : 'Facultatif (connexion en 1 clic si renseigné)';
  $('#clearVncOnlyPassword').hidden = !h?.hasVncPassword;
  $('#vncError').textContent = '';
  closeDrawer();
  openModal($('#vncDialog'));
  vncField('name').focus();
}
$('#vncDelete').onclick = async () => {
  const h = editingVnc;
  if (!h) return;
  $('#vncDialog').close();
  await deleteHost(h);
};
vncForm.onsubmit = async e => {
  e.preventDefault();
  const b = $('#vncSave');
  const data = {
    kind: 'vnc',
    name: vncField('name').value.trim(),
    group: vncField('group').value.trim(),
    address: vncField('address').value.trim(),
    port: Number(vncField('port').value) || 5900,
    username: vncField('username').value.trim(),
    mac: vncField('mac').value.trim(),
    wolBroadcast: vncField('wolBroadcast').value.trim(),
  };
  if (vncField('vncPassword').value) data.vncPassword = vncField('vncPassword').value;
  if (vncField('clearVncPassword').checked) data.clearVncPassword = true;
  busy(b, true);
  try {
    await api(editingVnc ? '/api/hosts/' + editingVnc.id : '/api/hosts', editingVnc ? 'PUT' : 'POST', data);
    $('#vncDialog').close();
    toast(editingVnc ? `${data.name} mis à jour` : `${data.name} ajouté`, 'ok');
    load();
  } catch (err) { $('#vncError').textContent = err.message; }
  busy(b, false);
};
/* « Vérifier l'empreinte » : CometSSH récupère celle que présente le serveur, sans s'authentifier (rien n'est envoyé).
   Différente ou jamais confirmée : on la montre avec la commande pour la comparer sur le serveur lui-même, puis on
   l'accepte avec le mot de passe. Remplace l'ancien « Oublier », qui laissait la connexion suivante tout accepter. */
const KEY_FILES = { 'ssh-ed25519': 'ed25519', 'ssh-rsa': 'rsa', 'ssh-dss': 'dsa' };
const keyFile = type => `/etc/ssh/ssh_host_${KEY_FILES[type] || (/^ecdsa/.test(type) ? 'ecdsa' : 'ed25519')}_key.pub`;
$('#verifyFp').onclick = async () => {
  const b = $('#verifyFp'), host = editing; $('#hostError').textContent = '';
  busy(b, true);
  let r;
  try { r = await api(`/api/hosts/${host.id}/probe-fp`, 'POST', {}); } catch (err) { $('#hostError').textContent = err.message; }
  busy(b, false);
  if (!r) return;
  if (r.known) return toast('Empreinte identique à celle enregistrée : rien à faire', 'ok');
  const detail = (r.stored ? `Empreinte enregistrée :\n${r.stored}\n\nEmpreinte présentée maintenant :\n${r.fp}` : `Empreinte présentée par le serveur :\n${r.fp}`)
    + `\n\nComparez-la sur le serveur lui-même (sa console, ou une connexion dont vous êtes sûr) avec :\nssh-keygen -lf ${keyFile(r.type)}`
    + `\n\nN’acceptez que si elles sont identiques. ${r.stored ? 'Sans réinstallation de votre part, quelqu’un se fait peut-être passer pour ce serveur.' : 'Sinon, quelqu’un se fait peut-être passer pour ce serveur.'}`;
  if (!await ask({ title: r.stored ? `L’empreinte de ${host.name} a changé` : `Confirmer l’empreinte de ${host.name}`, detail, ok: 'Elle est identique, l’accepter', danger: !!r.stored })) return;
  if (!acct) await loadAccount().catch(() => {});
  const saved = await confirmIdentity({ title: 'Accepter cette empreinte', detail: `${host.name} : ${r.fp}`, ok: 'Accepter', totp: acct?.totp },
    v => api(`/api/hosts/${host.id}/accept-fp`, 'POST', { fp: r.fp, ...v }));
  if (!saved?.id) return;
  if (editing?.id === saved.id) { editing = { ...editing, ...saved }; showFp(); hostKit.note('', ''); }
  toast('Empreinte acceptée', 'ok'); load();
};
form.onsubmit = async e => {
  e.preventDefault();
  const data = hostKit.payload(formData()), b = $('#hostSave');
  const fp = hostKit.fpFor(data); if (fp) data.fp = fp;
  busy(b, true);
  try {
    await api(editing ? '/api/hosts/' + editing.id : '/api/hosts', editing ? 'PUT' : 'POST', data);
    $('#hostDialog').close();
    toast(editing ? `${data.name} mis à jour` : `${data.name} ajouté`, 'ok');
    load();
  } catch (err) { $('#hostError').textContent = err.message; }
  busy(b, false);
};

