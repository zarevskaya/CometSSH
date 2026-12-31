/* ---------- Onglets : un par machine en haut ; dessous, ses terminaux, explorateurs et fichiers ouverts ----------
   Chaque machine retient son dernier sous-onglet : revenir sur elle rouvre ce qu'on y faisait.
   Affichage scindé : une machine peut montrer deux de ses onglets à la fois (split.a à gauche ou en haut,
   split.b à droite ou en bas). Le panneau actif est g.last ; choisir un autre sous-onglet le remplace.
   Les onglets se réordonnent par glisser-déposer (appui long sur écran tactile) ou Ctrl Alt Maj + flèches. */
const groups = new Map();   // id de la machine → { id, name, tab, last, split: null | { a, b, ratio } }
const groupTabs = g => tabs.filter(t => t.hostId === g.id);

/* Disposition des onglets, gardée pour cet onglet du navigateur (sessionStorage) : un rechargement (F5) rouvre
   les machines, terminaux (qui reprennent leur shell), dossiers de l'explorateur et fichiers de l'éditeur.
   Les modifications non enregistrées ne sont pas gardées : le navigateur prévient avant de recharger. */
const LAYOUT = 'bastion.onglets';
// « Rouvrir comme je l'ai laissé » : la même disposition, gardée aussi sur l'appareil (localStorage) pour la prochaine ouverture.
const LAYOUT_KEPT = 'bastion.onglets.garde';
let layoutTimer = null, restoring = false;
function saveLayout() {
  if (restoring) return;
  clearTimeout(layoutTimer);
  layoutTimer = setTimeout(writeLayout, 150);
}
function writeLayout() {
  layoutTimer = null;
  const order = [...groups.values()].flatMap(groupTabs);           // ordre affiché : machines, puis leurs onglets
  const items = order.map(t => {
    const sp = groups.get(t.hostId)?.split, pane = sp?.a === t ? 'a' : sp?.b === t ? 'b' : null;
    return { kind: t.kind, host: t.hostId, label: t.label,
      ...(t.kind === 'term' ? { shell: t.shellId, cwd: t.cwd || '' } : (t.kind === 'rdp' || t.kind === 'vnc') ? {} : { path: t.path }),
      ...(pane && { pane }), ...(pane === 'a' && { ratio: sp.ratio }) };
  });
  const active = order.indexOf(current);
  const data = JSON.stringify({ v: 1, active, items });
  try { items.length ? sessionStorage.setItem(LAYOUT, data) : sessionStorage.removeItem(LAYOUT); } catch {}
  try { if (reopenTabs) items.length ? localStorage.setItem(LAYOUT_KEPT, data) : localStorage.removeItem(LAYOUT_KEPT); } catch {}
}
// Rechargement juste après un changement : on écrit tout de suite ce qui attendait.
addEventListener('pagehide', () => { if (layoutTimer && !restoring) { clearTimeout(layoutTimer); writeLayout(); } });
async function restoreLayout() {
  if (tabs.length) return;
  let saved; try { saved = JSON.parse(sessionStorage.getItem(LAYOUT) || (reopenTabs && localStorage.getItem(LAYOUT_KEPT)) || 'null'); } catch {}
  const reopenPage = (() => { try { return sessionStorage.getItem('bastion.page') || ''; } catch { return ''; } })();
  const applyReopenPage = () => {
    if (reopenPage === 'stats' && typeof openStats === 'function') openStats();
    else if (reopenPage.startsWith('settings:') && typeof openSettings === 'function') openSettings(reopenPage.slice(9));
  };
  if (saved?.v !== 1 || !Array.isArray(saved.items)) { applyReopenPage(); return; }
  restoring = true;
  const made = [];
  try {
    for (const it of saved.items) {
      const h = hosts.find(x => x.id === it.host), before = tabs.length;
      if (h && it.kind === 'term') open(h, typeof it.cwd === 'string' ? it.cwd : '', { shell: typeof it.shell === 'string' ? it.shell : null, label: it.label });
      else if (h && it.kind === 'files') openFiles(h, typeof it.path === 'string' ? it.path : null);
      else if (h && it.kind === 'rdp') openRdp(h);
      else if (h && it.kind === 'vnc') openVnc(h);
      else if (h && it.kind === 'edit' && typeof it.path === 'string') await openEditor(h, it.path).catch(() => {});
      made.push(tabs.length > before ? tabs.at(-1) : null);
    }
  } finally { restoring = false; }
  saved.items.forEach((it, i) => {                                 // affichages scindés
    const a = made[i]; if (it.pane !== 'a' || !a) return;
    const b = made.find((x, j) => x && saved.items[j].pane === 'b' && x.hostId === a.hostId);
    if (b) groups.get(a.hostId).split = { a, b, ratio: Math.min(.8, Math.max(.2, +it.ratio || .5)) };
  });
  const want = made[saved.active] || tabs.at(-1);
  if (want) select(want);
  saveLayout();
  applyReopenPage();
}
// Déconnexion : l'onglet du navigateur oublie sa disposition ; celle gardée pour la prochaine ouverture reste (si le réglage est actif).
const forgetLayout = () => { try { sessionStorage.removeItem(LAYOUT); sessionStorage.removeItem('bastion.page'); sessionStorage.removeItem('bastion.hist'); } catch {} };
const forgetKeptLayout = () => { try { localStorage.removeItem(LAYOUT_KEPT); } catch {} };
// « En quittant : tout fermer » : la page prévient le serveur en partant ; un rechargement annule la fermeture.
addEventListener('pagehide', () => {
  if (leaveMode !== 'close' || $('#app').hidden) return;
  try { fetch('/api/leave', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {}); } catch {}
});

let current = null;          // sous-onglet actif (celui qui reçoit le clavier)
const panesOf = g => g?.split ? [g.split.a, g.split.b].filter(Boolean) : g?.last ? [g.last] : [];
function select(t) {
  if (t) closePages();
  const g = t && groups.get(t.hostId);
  if (g?.split) {
    const sp = g.split;
    if (!sp.a && t !== sp.b) sp.a = t;                                 // « Scinder à gauche avec un nouvel onglet »
    else if (!sp.b && t !== sp.a) sp.b = t;                            // « Scinder à droite avec un nouvel onglet »
    else if (t !== sp.a && t !== sp.b) sp[g.last === sp.b ? 'b' : 'a'] = t;   // remplace le panneau actif
  }
  if (g) g.last = t;
  current = t || null;
  for (const x of tabs) { x.tab.classList.toggle('on', x === t); x.tab.setAttribute('aria-selected', x === t); }
  for (const x of groups.values()) { x.tab.classList.toggle('on', x === g); x.tab.setAttribute('aria-selected', x === g); }
  layoutPanes();
  renderSubtabs(g);
  markHosts();
  $('#empty').hidden = !!t;
  if (!t) renderQuick();
  g?.tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  t?.tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  t?.onShow?.();
  saveLayout();
}
// Place les onglets visibles : un seul en plein, ou deux de part et d'autre de la barre de séparation.
const splitter = el('div', { className: 'splitter', role: 'separator', title: 'Glisser pour redimensionner · double-clic : moitié-moitié', hidden: true });
$('#terms').append(splitter);
function layoutPanes() {
  const g = current && groups.get(current.hostId), shown = panesOf(g), sp = g?.split?.a && g?.split?.b && g.split;
  const vertical = $('#terms').clientWidth > 0 && $('#terms').clientWidth < 700;   // écran étroit : l'un sous l'autre
  for (const x of tabs) {
    x.box.hidden = !shown.includes(x);
    x.box.style.left = x.box.style.right = x.box.style.top = x.box.style.bottom = '';
    x.box.classList.toggle('pane', !!sp && shown.includes(x));
    x.box.classList.toggle('pane-on', !!sp && x === current);
    x.tab.classList.toggle('pane', !!sp && shown.includes(x));
    const tag = x.tab.querySelector('.pane-tag');
    if (tag) tag.textContent = sp && x === sp.a ? (vertical ? 'H' : 'G') : sp && x === sp.b ? (vertical ? 'B' : 'D') : '';
  }
  splitter.hidden = !sp;
  $('#terms').classList.toggle('split-v', !!sp && vertical);
  if (sp) placeSplit(sp, vertical);
}
// Position des deux volets et de la barre : de simples styles, sans rien redessiner.
function placeSplit(sp, vertical) {
  const r = sp.ratio, [first, last] = vertical ? ['bottom', 'top'] : ['right', 'left'];
  sp.a.box.style[first] = `calc(${((1 - r) * 100).toFixed(2)}% + 4px)`;
  sp.b.box.style[last] = `calc(${(r * 100).toFixed(2)}% + 4px)`;
  splitter.style.left = splitter.style.top = '';
  splitter.style[vertical ? 'top' : 'left'] = `calc(${(r * 100).toFixed(2)}% - 4px)`;
}
const refit = () => { for (const t of panesOf(current && groups.get(current.hostId))) t.onResize?.(); };
/* Glisser la barre : seuls les volets bougent, une fois par image. Le terminal (remise en page de tout l'historique, nouvelle
   taille envoyée au serveur) et l'éditeur ne se recalent qu'au lâcher ou après une courte pause : fluide même sur téléphone. */
splitter.onpointerdown = e => {
  const g = current && groups.get(current.hostId); if (!g?.split) return;
  e.preventDefault(); splitter.setPointerCapture(e.pointerId); splitter.classList.add('drag');
  const box = $('#terms').getBoundingClientRect(), v = $('#terms').classList.contains('split-v');   // mesuré une seule fois
  let frame = 0, pause = 0;
  splitter.onpointermove = ev => {
    if (!g.split) return;                                                 // volet fermé pendant le geste
    g.split.ratio = Math.min(.8, Math.max(.2, v ? (ev.clientY - box.top) / box.height : (ev.clientX - box.left) / box.width));
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (g.split) placeSplit(g.split, v); });
    clearTimeout(pause); pause = setTimeout(refit, 150);
  };
  splitter.onpointerup = splitter.onpointercancel = () => {
    splitter.onpointermove = splitter.onpointerup = splitter.onpointercancel = null;
    cancelAnimationFrame(frame); clearTimeout(pause);
    if (g.split) placeSplit(g.split, v);
    splitter.classList.remove('drag'); refit(); saveLayout();
  };
};
splitter.ondblclick = () => { const g = current && groups.get(current.hostId); if (g?.split) { g.split.ratio = .5; layoutPanes(); refit(); saveLayout(); } };

function alignSplitOrder(g) {
  if (!g?.split?.a || !g.split.b) return;
  const ia = tabs.indexOf(g.split.a), ib = tabs.indexOf(g.split.b);
  if (ia >= 0 && ib >= 0 && ia > ib) { [tabs[ia], tabs[ib]] = [tabs[ib], tabs[ia]]; }
}

function swapSplit(g) {
  if (!g?.split?.a || !g.split.b) return;
  [g.split.a, g.split.b] = [g.split.b, g.split.a];
  alignSplitOrder(g);
  layoutPanes(); renderSubtabs(g); refit(); saveLayout();
}

function setSplitPane(g, side, target) {
  const other = side === 'a' ? 'b' : 'a';
  const ts = groupTabs(g);
  const curOther = g.split?.[other] || (g.last !== target ? g.last : ts.find(x => x !== target)) || null;
  if (!curOther) return;
  if (g.split && g.split[other] === target) return swapSplit(g);
  g.split = { a: side === 'a' ? target : curOther, b: side === 'b' ? target : curOther, ratio: g.split?.ratio || .5 };
  alignSplitOrder(g);
  select(target);
}

function openSplitNew(g, side, kind) {
  const h = hosts.find(x => x.id === g.id); if (!h) return;
  const keep = g.split ? g.split[side === 'a' ? 'b' : 'a'] : g.last;
  g.split = side === 'a' ? { a: null, b: keep, ratio: g.split?.ratio || .5 } : { a: keep, b: null, ratio: g.split?.ratio || .5 };
  if (kind === 'files') openFiles(h); else open(h);
  if (g.split?.a && g.split?.b) { alignSplitOrder(g); renderSubtabs(g); }
  else { g.split = null; renderSubtabs(g); }
}

function openSplitPopover(g, anchor) {
  const existing = document.querySelector('.bg-pop.split-pop');
  document.querySelectorAll('.bg-pop').forEach(x => x.remove());
  if (existing) { anchor.setAttribute('aria-expanded', 'false'); return; }
  const h = hosts.find(x => x.id === g.id), ts = groupTabs(g);
  const vertical = $('#terms').clientWidth > 0 && $('#terms').clientWidth < 700;
  const col = (side, title) => {
    const activeTab = g.split ? g.split[side] : (side === 'a' ? g.last : null);
    const items = ts.map(t => {
      const ico = t.kind === 'term' ? 'terminal' : t.kind === 'files' ? 'folder' : 'code';
      const on = activeTab === t;
      const sole = ts.length === 1 && !on;
      return el('button', { type: 'button', className: 'sp-opt' + (on ? ' on' : ''), disabled: sole,
        title: sole ? 'Ouvrez un second onglet pour scinder' : t.label,
        onclick: () => { closePop(); setSplitPane(g, side, t); } },
        icon(ico), el('span', { className: 'ell', textContent: t.label }), on ? icon('check') : '');
    });
    const news = h ? [
      el('div', { className: 'sp-new' },
        el('button', { type: 'button', className: 'btn sm ghost', onclick: () => { closePop(); openSplitNew(g, side, 'term'); } }, icon('plus'), 'Terminal'),
        el('button', { type: 'button', className: 'btn sm ghost', onclick: () => { closePop(); openSplitNew(g, side, 'files'); } }, icon('plus'), 'Fichiers'))
    ] : [];
    return el('div', { className: 'sp-col' },
      el('div', { className: 'sp-col-title', textContent: title }),
      el('div', { className: 'sp-list' }, ...items),
      ...news);
  };
  const closePop = () => { pop.remove(); anchor.setAttribute('aria-expanded', 'false'); detach(); };
  const pop = el('div', { className: 'bg-pop split-pop', role: 'dialog', 'aria-label': 'Affichage scindé' },
    el('div', { className: 'sp-head' },
      el('strong', { textContent: 'Affichage scindé' }),
      g.split ? el('div', { className: 'sp-head-acts' },
        el('button', { type: 'button', className: 'btn sm ghost', title: 'Inverser les deux volets',
          onclick: () => { closePop(); swapSplit(g); } }, icon('swap'), 'Inverser'),
        el('button', { type: 'button', className: 'btn sm ghost', title: 'Quitter le mode scindé',
          onclick: () => { closePop(); g.split = null; select(g.last); } }, icon('x'), 'Quitter')) : ''),
    el('div', { className: 'sp-cols' },
      col('a', vertical ? 'Volet haut' : 'Volet gauche'),
      col('b', vertical ? 'Volet bas' : 'Volet droit')));
  document.body.append(pop);
  anchor.setAttribute('aria-expanded', 'true');
  const r = anchor.getBoundingClientRect();
  pop.style.top = Math.min(window.innerHeight - pop.offsetHeight - 10, r.bottom + 6) + 'px';
  pop.style.left = Math.max(10, Math.min(window.innerWidth - pop.offsetWidth - 10, r.right - pop.offsetWidth)) + 'px';
  const close = ev => {
    if (!pop.isConnected) { detach(); return; }
    if (!pop.contains(ev.target) && !anchor.contains(ev.target)) closePop();
  };
  const onEsc = ev => { if (ev.key === 'Escape') closePop(); };
  const detach = () => { document.removeEventListener('click', close); document.removeEventListener('keydown', onEsc); };
  setTimeout(() => { document.addEventListener('click', close); document.addEventListener('keydown', onEsc); }, 0);
}

function toggleSplit(g, anchor) {
  const ts = groupTabs(g);
  if (!g.split && ts.length === 2) {
    g.split = { a: ts[0], b: ts[1], ratio: .5 };
    select(g.last || ts[0]);
    return;
  }
  openSplitPopover(g, anchor);
}

function applyTabColor(node, h) {
  if (!node) return;
  if (!h) { node.style.removeProperty('--th'); node.style.removeProperty('--ts'); return; }
  const { hue, sat } = tabColorOf(h);
  node.style.setProperty('--th', hue);
  node.style.setProperty('--ts', sat);
}
function renderSubtabs(g) {
  const bar = $('#subtabs');
  bar.hidden = !g;
  if (!g) { applyTabColor(bar, null); return bar.replaceChildren(); }
  const h = hosts.find(x => x.id === g.id), ts = groupTabs(g);
  applyTabColor(bar, h);
  const addBtn = h ? iconBtn('plus', `Ouvrir sur ${h.name}…`, ev => menu(ev.currentTarget, h.kind === 'rdp' ? [
    { icon: 'monitor', label: 'Bureau distant (IronRDP)', run: () => openRdp(h) },
  ] : h.kind === 'vnc' ? [
    { icon: 'tv', label: 'Bureau distant (VNC)', run: () => openVnc(h) },
  ] : [
    { icon: 'terminal', label: 'Nouveau terminal', run: () => open(h) },
    { icon: 'folder', label: 'Explorateur de fichiers', run: () => openFiles(h) },
  ]), 'sub-add') : '';
  const tabsZone = el('div', { className: 'sub-tabs' }, ...ts.map(t => t.tab), addBtn);

  const splitBtn = el('button', { type: 'button', className: 'sub-pill sub-split' + (g.split ? ' on' : ''),
    title: g.split ? 'Configurer l’affichage scindé' : ts.length === 2 ? 'Scinder côte à côte' : 'Afficher deux onglets côte à côte',
    onclick: ev => { ev.stopPropagation(); toggleSplit(g, ev.currentTarget); } },
    icon('split'), el('span', { className: 'lbl', textContent: 'Scinder' }));
  splitBtn.setAttribute('aria-pressed', !!g.split);

  const splitGroup = el('div', { className: 'sub-split-group' },
    splitBtn,
    g.split ? iconBtn('swap', 'Inverser gauche / droite', () => swapSplit(g), 'sub-tool') : '',
    g.split ? iconBtn('x', 'Quitter l’affichage scindé', () => { g.split = null; select(g.last); }, 'sub-tool') : '');

  const acts = current && current.hostId === g.id && current.subActions?.length ? current.subActions : [];
  const toolsZone = el('div', { className: 'sub-tools' },
    splitGroup,
    acts.length ? el('span', { className: 'sub-sep', ariaHidden: 'true' }) : '',
    acts.length ? el('div', { className: 'sub-acts', role: 'group', 'aria-label': 'Actions de l’onglet actif' }, ...acts) : '');

  bar.replaceChildren(tabsZone, toolsZone);
}
// État d'une machine dans la barre du haut : terminal connecté, nombre d'onglets, fichiers non enregistrés.
function refreshGroups() {
  for (const g of groups.values()) {
    const ts = groupTabs(g), terms = ts.filter(t => t.kind === 'term');
    g.tab.dataset.state = terms.some(t => t.state === 'on') ? 'on' : terms.some(t => t.state === 'wait') ? 'wait' : terms.length && terms.every(t => t.state === 'off') ? 'off' : '';
    if (!g.tab.dataset.state) delete g.tab.dataset.state;
    const dirty = ts.filter(t => t.dirty).length;
    g.tab.classList.toggle('dirty', dirty > 0);
    const n = g.tab.querySelector('.cnt');
    n.textContent = ts.length > 1 ? ts.length : '';
    n.title = (ts.length > 1 ? `${ts.length} onglets` : '') + (dirty ? ` · ${dirty} fichier${dirty > 1 ? 's' : ''} non enregistré${dirty > 1 ? 's' : ''}` : '');
    const h = hosts.find(x => x.id === g.id);
    applyTabColor(g.tab, h);
    if (current?.hostId === g.id) applyTabColor($('#subtabs'), h);
    const name = h?.name;                // machine renommée entre-temps
    if (name && name !== g.name) { g.name = name; g.tab.querySelector('.tn').textContent = name; }
  }
}
function setState(t, state) { t.state = state; t.tab.dataset.state = state; refreshDots(); }

async function closeTab(t, { confirmed = false } = {}) {
  if (!confirmed && t.canClose && !await t.canClose()) return;   // ex. éditeur avec des modifications non enregistrées
  if (!tabs.includes(t)) return;
  const g = groups.get(t.hostId), siblings = groupTabs(g), wasOn = t.tab.classList.contains('on');
  const i = siblings.indexOf(t);
  t.dispose?.(); t.box.remove(); t.tab.remove(); tabs.splice(tabs.indexOf(t), 1);
  if (current === t) current = null;
  const rest = groupTabs(g);
  const partner = g.split && (g.split.a === t ? g.split.b : g.split.b === t ? g.split.a : undefined);
  if (partner !== undefined) g.split = null;                       // un des deux panneaux fermé : l'autre reprend toute la place
  if (g.last === t) g.last = partner || rest[Math.min(i, rest.length - 1)] || null;
  if (!rest.length) {                                   // plus rien d'ouvert sur cette machine : son onglet disparaît
    const order = [...groups.values()], gi = order.indexOf(g);
    g.tab.remove(); groups.delete(g.id);
    if (wasOn) { const next = order[gi + 1] || order[gi - 1]; select(next ? next.last || groupTabs(next)[0] : null); }
  } else if (wasOn || (partner && current && current.hostId === g.id)) select(g.last);
  else renderSubtabs(current && groups.get(current.hostId));
  refreshDots(); refreshGroups(); saveLayout();
}
async function closeGroup(g) {
  const ts = groupTabs(g), dirty = ts.filter(t => t.dirty);
  if (dirty.length && !await ask({ title: `Fermer tout ${g.name} ?`, ok: 'Tout fermer', danger: true,
    detail: `${dirty.length} fichier${dirty.length > 1 ? 's' : ''} non enregistré${dirty.length > 1 ? 's' : ''} (${dirty.map(t => t.label).join(', ')}) : les modifications seront perdues.` })) return;
  for (const t of ts) await closeTab(t, { confirmed: true });
}

function groupFor(hostId) {
  if (groups.has(hostId)) return groups.get(hostId);
  const host = hosts.find(h => h.id === hostId), name = host?.name || 'Serveur';
  const g = { id: hostId, name, last: null };
  g.tab = el('div', { className: 'tab host', role: 'tab' },
    el('button', { type: 'button', className: 'tl', title: name, onclick: () => select(g.last || groupTabs(g)[0]) },
      host ? avatar(host, 'av mini') : icon('server'), el('span', { className: 'tn', textContent: name }), el('span', { className: 'cnt' }), el('span', { className: 'dot' })),
    iconBtn('x', `Fermer tous les onglets de ${name}`, () => closeGroup(g), 'tx'));
  applyTabColor(g.tab, host);
  g.tab.onauxclick = e => { if (e.button === 1) { e.preventDefault(); closeGroup(g); } };
  groups.set(hostId, g); $('#tabs').append(g.tab);
  return g;
}
// Nom d'un sous-onglet : « Terminal », puis « Terminal 2 », « Terminal 3 »… (le plus petit numéro libre).
function freeLabel(g, base, want = null) {
  const used = new Set(groupTabs(g).map(t => t.label));
  if (want && want.startsWith(base) && !used.has(want)) return want;   // nom d'avant le rechargement
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`)) return `${base} ${n}`;
}
function addTab(t, label, ico) {
  const g = groupFor(t.hostId);
  t.label = freeLabel(g, label, t.wantLabel);
  t.tab = el('div', { className: 'tab sub', role: 'tab' },
    el('button', { type: 'button', className: 'tl', title: t.label, onclick: () => select(t) },
      icon(ico), el('span', { className: 'tn', textContent: t.label }), el('span', { className: 'pane-tag' }), el('span', { className: 'dot' })),
    iconBtn('x', 'Fermer l’onglet', () => closeTab(t), 'tx'));
  t.tab.onauxclick = e => { if (e.button === 1) { e.preventDefault(); closeTab(t); } };
  t.box.addEventListener('pointerdown', () => { if (t !== current && t.box.classList.contains('pane')) select(t); }, true);
  $('#terms').append(t.box); tabs.push(t);
  select(t); refreshGroups(); closeDrawer();
}
// Ctrl Alt ← / → : sous-onglet précédent ou suivant ; Ctrl Alt ↑ / ↓ : machine précédente ou suivante.
function cycleTab(dir, tabLevel) {
  const cur = tabs.find(t => t.tab.classList.contains('on'));
  if (!cur) return;
  if (tabLevel === 'sub') {
    const ts = groupTabs(groups.get(cur.hostId));
    return select(ts[(ts.indexOf(cur) + dir + ts.length) % ts.length]);
  }
  const gs = [...groups.values()], gi = gs.indexOf(groups.get(cur.hostId)), g = gs[(gi + dir + gs.length) % gs.length];
  select(g.last || groupTabs(g)[0]);
}
// L'ordre affiché (DOM) devient l'ordre des données : machines, puis onglets de chacune.
function syncOrder() {
  const byEl = new Map(tabs.map(t => [t.tab, t]));
  const hostOrder = [...$('#tabs').children].map(e => [...groups.values()].find(g => g.tab === e)).filter(Boolean);
  const entries = new Map(hostOrder.map(g => [g.id, g])); groups.clear(); for (const [k, g] of entries) groups.set(k, g);
  const cur = current && groups.get(current.hostId);
  const subOrder = cur ? [...$('#subtabs').querySelectorAll('.tab.sub')].map(e => byEl.get(e)).filter(Boolean) : [];
  const ordered = [...groups.values()].flatMap(g => g === cur ? subOrder : groupTabs(g));
  tabs.splice(0, tabs.length, ...ordered);
  if (cur?.split?.a && cur.split.b) {
    const ia = subOrder.indexOf(cur.split.a), ib = subOrder.indexOf(cur.split.b);
    if (ia >= 0 && ib >= 0 && ia > ib) {
      [cur.split.a, cur.split.b] = [cur.split.b, cur.split.a];
      layoutPanes(); refit();
    }
  }
  saveLayout();
}
// Ctrl Alt Maj ← / → : déplace le sous-onglet ; ↑ / ↓ : déplace la machine.
function moveTab(dir, tabLevel) {
  if (!current) return;
  const item = tabLevel === 'sub' ? current.tab : groups.get(current.hostId).tab;
  const sibs = [...item.parentElement.querySelectorAll(tabLevel === 'sub' ? '.tab.sub' : '.tab.host')], i = sibs.indexOf(item);
  const other = sibs[i + dir]; if (!other) return;
  dir > 0 ? other.after(item) : other.before(item);
  syncOrder(); item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
/* Glisser-déposer dans une barre d'onglets. Souris : dès 5 px de déplacement. Tactile : appui long (350 ms),
   sinon le geste reste un défilement de la barre. */
function sortable(bar, selector) {
  let st = null, quietUntil = 0;
  bar.addEventListener('click', e => { if (performance.now() < quietUntil) { e.stopPropagation(); e.preventDefault(); } }, true);
  const end = () => {
    if (!st) return;
    clearTimeout(st.timer); st.item.classList.remove('lift', 'dragging'); bar.classList.remove('sorting');
    if (st.dragging) { quietUntil = performance.now() + 100; syncOrder(); }   // le clic qui suit le relâchement n'ouvre rien
    st = null;
  };
  bar.addEventListener('pointerdown', e => {
    const item = e.target.closest(selector);
    if (!item || e.button !== 0 || e.target.closest('.ib')) return;
    const isTouch = e.pointerType !== 'mouse';
    st = { item, x: e.clientX, id: e.pointerId, armed: !isTouch, dragging: false, touch: isTouch };
    if (isTouch) st.timer = setTimeout(() => { if (!st) return; st.armed = true; item.classList.add('lift'); navigator.vibrate?.(8); }, 350);
  });
  bar.addEventListener('pointermove', e => {
    if (!st || e.pointerId !== st.id) return;
    const dx = e.clientX - st.x;
    if (!st.dragging) {
      if (!st.armed) { if (Math.abs(dx) > 8) { clearTimeout(st.timer); st = null; } return; }
      if (Math.abs(dx) < 5) return;
      st.dragging = true; st.item.classList.add('dragging'); bar.classList.add('sorting');
      try { st.item.setPointerCapture(e.pointerId); } catch {}
    }
    const sibs = [...bar.querySelectorAll(selector)], i = sibs.indexOf(st.item), next = sibs[i + 1], prev = sibs[i - 1];
    const mid = n => { const r = n.getBoundingClientRect(); return r.left + r.width / 2; };
    if (next && e.clientX > mid(next)) next.after(st.item);
    else if (prev && e.clientX < mid(prev)) prev.before(st.item);
  });
  bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
  // Pendant un glissement tactile, la barre ne doit pas défiler.
  bar.addEventListener('touchmove', e => { if (st?.armed) e.preventDefault(); }, { passive: false });
  bar.addEventListener('contextmenu', e => { if (st?.touch) e.preventDefault(); });
}
sortable($('#tabs'), '.tab.host');
sortable($('#subtabs'), '.tab.sub');
new ResizeObserver(() => { layoutPanes(); refit(); }).observe($('#terms'));
