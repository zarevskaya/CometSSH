/* ---------- Explorateur de fichiers (SFTP) ---------- */
const parentDir = p => p.replace(/\/[^/]+\/?$/, '') || '/';
const joinPath = (dir, name) => name.startsWith('/') ? name : (dir.endsWith('/') ? dir : dir + '/') + name;
const humanSize = n => { const u = ['o', 'Ko', 'Mo', 'Go', 'To']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return (i ? n.toFixed(n < 10 ? 1 : 0) : n) + ' ' + u[i]; };
const rwx = (type, m) => (type === 'd' ? 'd' : type === 'l' ? 'l' : '-') +
  [6, 3, 0].map(s => ((m >> s) & 4 ? 'r' : '-') + ((m >> s) & 2 ? 'w' : '-') + ((m >> s) & 1 ? 'x' : '-')).join('');
/* Tri de l'explorateur : par n'importe quelle colonne affichée (nom, taille, date, droits) ou par type (extension).
   Les dossiers restent en haut. Choix gardé sur l'appareil (bastion.fsort), le même pour tous les explorateurs. */
const FSORT_KEYS = { name: 'Nom', size: 'Taille', mtime: 'Modifié', mode: 'Droits', type: 'Type' };
const fsortGet = () => { const v = store.get('fsort', null); return v && FSORT_KEYS[v.k] && (v.d === 1 || v.d === -1) ? v : { k: 'name', d: 1 }; };
const extOf = n => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i + 1).toLowerCase() : ''; };
const byName = (a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true });
function fileSorter({ k, d }) {
  const isDir = e => e.type === 'd' || e.target === 'd';
  return (a, b) => {
    const da = isDir(a), db = isDir(b);
    if (da !== db) return db - da;                                 // dossiers d'abord, quel que soit l'ordre
    let c = 0;
    if (k === 'size') c = da ? 0 : (a.size || 0) - (b.size || 0);   // un dossier n'a pas de taille affichée : rangé par nom
    else if (k === 'mtime') c = (a.mtime || 0) - (b.mtime || 0);
    else if (k === 'mode') c = ((a.mode || 0) & 0o7777) - ((b.mode || 0) & 0o7777);
    else if (k === 'type') c = da ? 0 : extOf(a.name).localeCompare(extOf(b.name), 'fr');
    // À égalité (ou dossiers, sans taille ni type), toujours par nom de A à Z, quel que soit le sens choisi.
    return k === 'name' ? byName(a, b) * d : c * d || byName(a, b);
  };
}
const EXT = {
  archive: /\.(zip|tar|gz|tgz|bz2|xz|zst|7z|rar)$/i,
  image: /\.(png|jpe?g|gif|webp|svg|avif|ico|bmp)$/i,
  code: /\.(js|mjs|ts|json|ya?ml|toml|ini|conf|cfg|env|sh|bash|py|rb|go|rs|php|html?|css|md|xml|sql|service|lua)$|^(dockerfile|makefile|\.bashrc|\.profile|\.zshrc)$/i,
};
const fileIcon = (e, dir) => dir ? 'folder' : e.type === 'l' ? 'link' : Object.keys(EXT).find(k => EXT[k].test(e.name)) || 'file';
const fmtDate = s => new Date(s * 1000).toLocaleString('fr', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const foldName = x => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function fileMatcher(query) {
  const q = foldName(query.trim());
  if (!q) return () => true;
  if (!/[*?]/.test(q)) return name => foldName(name).includes(q);
  const re = new RegExp('^' + q.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
  return name => re.test(foldName(name));
}

function renderCrumbs(box, path, go) {
  const parts = path.split('/').filter(Boolean);
  const root = el('button', { type: 'button', className: 'crumb', title: 'Racine', onclick: e => { e.stopPropagation(); go('/'); } }, icon('server'));
  box.replaceChildren(root, ...parts.flatMap((p, i) => [el('span', { className: 'sep', textContent: '/' }),
    el('button', { type: 'button', className: 'crumb' + (i === parts.length - 1 ? ' cur' : ''), textContent: p,
      onclick: e => { e.stopPropagation(); go('/' + parts.slice(0, i + 1).join('/')); } })]));
  box.scrollLeft = box.scrollWidth;
}

/* ---------- Fenêtre « Déplacer vers » : un mini-explorateur de dossiers ---------- */
let pickSeq = 0;
function pickFolder(base, { title, from, moving, movingIsDir, verb = 'Déplacer' }) {
  return new Promise(resolve => {
    const d = $('#moveDialog'), list = $('#moveList'), okBtn = $('#moveOk'), hint = $('#moveHint');
    const crumbs = $('#moveCrumbs'), input = $('#movePath');
    let path = null, rows = [], index = 0, chosen = null;
    const inside = p => movingIsDir && (p === moving || p.startsWith(moving + '/'));
    $('#moveTitle').textContent = title;
    $('#moveFrom').textContent = 'Depuis ' + from;

    function update() {
      const same = path === from, loop = !!path && inside(path);
      okBtn.disabled = !path || same || loop;
      okBtn.replaceChildren(el('span', { className: 'ell', textContent: path ? `${verb} dans ${path}` : verb }));
      okBtn.title = path ? `${verb} dans ${path}` : '';
      hint.textContent = loop ? 'Impossible de déplacer un dossier dans lui-même' : same ? 'C’est déjà son dossier' : '';
    }
    function mark(scroll = true) {
      rows.forEach((b, i) => b.setAttribute('aria-selected', i === index));
      if (scroll) rows[index]?.scrollIntoView({ block: 'nearest' });
    }
    function step(dir) {
      if (!rows.length) return;
      for (let n = 0, i = index; n < rows.length; n++) {
        i = (i + dir + rows.length) % rows.length;
        if (!rows[i].disabled) { index = i; return mark(); }
      }
    }
    async function go(p) {
      const my = ++pickSeq;
      list.replaceChildren(...Array.from({ length: 6 }, (_, i) => el('div', { className: 'prow skel' },
        el('span', { className: 'shim', style: 'width:16px;height:16px' }), el('span', { className: 'shim', style: `width:${28 + (i * 23) % 40}%` }))));
      try {
        const r = await api(base + 'list?path=' + encodeURIComponent(p ?? ''));
        if (my !== pickSeq) return;                     // une navigation plus récente a pris le relais
        path = r.path; renderCrumbs(crumbs, path, go);
        const dirs = r.entries.filter(e => e.type === 'd' || e.target === 'd')
          .sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
        rows = dirs.map((e, i) => {
          const full = joinPath(path, e.name), off = inside(full);
          const b = el('button', { type: 'button', className: 'prow', disabled: off, tabIndex: -1,
            onclick: () => go(full), onpointermove: () => { if (!off && index !== i) { index = i; mark(false); } } },
            icon(e.type === 'l' ? 'link' : 'folder'), el('span', { className: 'ell', textContent: e.name }),
            off ? el('span', { className: 'ptag', textContent: 'élément déplacé' }) : icon('chevron'));
          b.setAttribute('role', 'option');
          return b;
        });
        list.replaceChildren(...(rows.length ? rows : [el('div', { className: 'fempty' }, icon('folder'), el('span', { textContent: 'Aucun sous-dossier' }),
          el('span', { textContent: 'Ce dossier peut quand même être la destination.' }))]));
        index = Math.max(0, rows.findIndex(b => !b.disabled)); mark();
      } catch (err) {
        if (my !== pickSeq) return;
        list.replaceChildren(el('div', { className: 'fempty' }, icon('alert'), el('span', { textContent: err.message })));
      }
      update();
    }
    const editPath = on => { crumbs.hidden = on; input.hidden = !on; if (on) { input.value = path || ''; input.focus(); input.select(); } };
    crumbs.onclick = () => editPath(true);
    input.onkeydown = e => {
      if (e.key === 'Enter') { e.preventDefault(); editPath(false); go(input.value.trim()); list.focus(); }
      if (e.key === 'Escape') { e.preventDefault(); editPath(false); list.focus(); }
    };
    input.onblur = () => editPath(false);
    $('#moveUp').onclick = () => path && go(parentDir(path));
    $('#moveRefresh').onclick = () => go(path);
    $('#moveMkdir').onclick = async () => {
      const name = await ask({ title: 'Nouveau dossier', detail: 'Dans ' + path, value: '', ok: 'Créer' });
      if (!name) return;
      try { await api(base + 'mkdir', 'POST', { path: joinPath(path, name) }); toast(`Dossier ${name} créé`, 'ok'); go(joinPath(path, name)); }
      catch (err) { toast(err.message, 'error'); }
      list.focus();
    };
    okBtn.onclick = () => { chosen = path; d.close(); };
    d.onkeydown = e => {
      if (e.target === input || $('#askDialog').open) return;
      if (e.key === 'Backspace') { e.preventDefault(); if (path) go(parentDir(path)); return; }
      if (e.target !== list) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); }
      if (e.key === 'Enter') { e.preventDefault(); const b = rows[index]; if (b && !b.disabled) b.click(); }
    };
    d.onclose = () => { ++pickSeq; resolve(chosen); };
    editPath(false); update();
    d.showModal(); list.focus();
    go(from);
  });
}

function openFiles(h, start = null) {
  touch(h);
  const base = `/api/sftp/${encodeURIComponent(h.id)}/`;
  const t = { kind: 'files', hostId: h.id, path: null };
  const crumbs = el('div', { className: 'crumbs', title: 'Cliquer pour saisir un chemin' });
  const pathInput = el('input', { className: 'path', spellcheck: false, hidden: true, placeholder: '/chemin/du/dossier' });
  const rows = el('tbody'), count = el('span'), info = el('span', { textContent: 'Glissez des fichiers ici pour les envoyer' });
  const list = el('div', { className: 'flist' }, el('table', { className: 'files' },
    el('thead', {}, el('tr', {}, ...['name', 'size', 'mtime', 'mode'].map(k => {
      const th = el('th', { className: k === 'size' ? 'num' : '' },
        el('button', { type: 'button', className: 'fsort', title: 'Trier par ' + FSORT_KEYS[k].toLowerCase(), onclick: () => setSort(k) },
          el('span', { textContent: FSORT_KEYS[k] }), el('i', { className: 'fsort-ar', ariaHidden: 'true' })));
      th.dataset.k = k; return th;
    }), el('th'))),
    rows));
  const picker = el('input', { type: 'file', multiple: true, hidden: true });
  const dropLabel = el('span');
  const say = (text, error = false) => { count.textContent = text; count.className = error ? 'error' : ''; };
  const entries = new Map();

  function skeleton() {
    rows.replaceChildren(...Array.from({ length: 7 }, (_, i) => el('tr', { className: 'skel' },
      el('td', {}, el('span', { style: `width:${30 + (i * 37) % 45}%` })), el('td', {}, el('span', { style: 'width:44px;margin-left:auto' })),
      el('td', {}, el('span', { style: 'width:110px' })), el('td', {}, el('span', { style: 'width:72px' })), el('td'))));
  }
  const showCrumbs = path => renderCrumbs(crumbs, path, go);
  const editPath = on => { crumbs.hidden = on; pathInput.hidden = !on; if (on) { pathInput.value = t.path || ''; pathInput.focus(); pathInput.select(); } };
  crumbs.onclick = () => editPath(true);
  pathInput.onkeydown = e => {
    if (e.key === 'Enter') { editPath(false); go(pathInput.value.trim()); }
    if (e.key === 'Escape') { e.preventDefault(); editPath(false); }
  };
  pathInput.onblur = () => editPath(false);

  async function go(path, { keepSearch = false } = {}) {
    if (!keepSearch) endSearch(false, false);   // la navigation affiche elle-même le nouveau dossier
    if (!t.path) skeleton();
    say('Chargement…');
    try {
      const seq = searchSeq, r = await api(base + 'list?path=' + encodeURIComponent(path ?? ''));
      if (keepSearch && seq !== searchSeq) return;   // une recherche lancée entre-temps garde l'affichage
      t.path = r.path; saveLayout(); showCrumbs(r.path); dropLabel.textContent = 'Déposer pour envoyer dans ' + r.path;
      lastList = r.entries;
      paintList();
      if (!r.entries.length) rows.append(el('tr', {}, el('td', { colSpan: 5 },
        el('div', { className: 'fempty' }, icon('folder'), el('span', { textContent: 'Dossier vide' }), el('span', { textContent: 'Glissez des fichiers ici ou utilisez « Envoyer ».' })))));
      say(`${r.entries.length} élément${r.entries.length > 1 ? 's' : ''}`);
      list.scrollTop = 0;
      shown = r.entries.length;
      if (!sBar.hidden) { updateScope(); if (sInput.value && scope !== 'all') applyFilter(); }
    } catch (err) {
      say(err.message, true);
      if (!t.path) rows.replaceChildren(el('tr', {}, el('td', { colSpan: 5 }, el('div', { className: 'fempty' }, icon('alert'), el('span', { textContent: err.message })))));
      toast(err.message, 'error');
    }
  }
  // Tri : liste du dossier ou résultats de recherche, redessinés dans le nouvel ordre (filtre du dossier réappliqué).
  let lastList = [];
  const isDirE = e => e.type === 'd' || e.target === 'd';
  function paintList() {
    lastList.sort(fileSorter(fsortGet()));
    entries.clear();
    rows.replaceChildren(...lastList.map(e => row(e, isDirE(e))));
  }
  function markSort() {
    const s = fsortGet();
    for (const th of list.querySelectorAll('thead th[data-k]')) {
      const on = th.dataset.k === s.k;
      th.setAttribute('aria-sort', on ? (s.d === 1 ? 'ascending' : 'descending') : 'none');
      th.classList.toggle('sorted', on);
      th.querySelector('.fsort-ar').textContent = on ? (s.d === 1 ? '↑' : '↓') : '';
    }
  }
  function setSort(k, dir) {
    const s = fsortGet();
    // 1er clic : nom et type de A à Z ; taille, date et droits du plus grand au plus petit (le plus utile). 2e clic : inverse.
    const d = dir || (s.k === k ? -s.d : (k === 'name' || k === 'type' ? 1 : -1));
    store.set('fsort', { k, d });
    markSort();
    if (deep) showResults(deep);
    else if (lastList.length) { paintList(); if (!sBar.hidden && sInput.value && scope !== 'all') applyFilter(); }
  }
  function sortMenu(anchor) {
    const s = fsortGet();
    const opt = (k, d, label) => ({ icon: s.k === k && s.d === d ? 'check' : 'blank', label, run: () => setSort(k, d) });
    menu(anchor, [
      opt('name', 1, 'Nom, de A à Z'), opt('name', -1, 'Nom, de Z à A'), '-',
      opt('size', -1, 'Taille, plus gros d’abord'), opt('size', 1, 'Taille, plus petits d’abord'), '-',
      opt('mtime', -1, 'Modifié, plus récents d’abord'), opt('mtime', 1, 'Modifié, plus anciens d’abord'), '-',
      opt('type', 1, 'Type (extension), de A à Z'), opt('type', -1, 'Type (extension), de Z à A'), '-',
      opt('mode', -1, 'Droits, les plus ouverts d’abord'), opt('mode', 1, 'Droits, les plus fermés d’abord')]);
  }
  function row(e, dir) {
    const full = joinPath(t.path, e.name);
    const edit = !dir && editable(e);
    const name = el('button', { type: 'button', className: 'fname', title: dir ? 'Ouvrir' : edit ? 'Modifier' : 'Télécharger',
      onclick: () => dir ? go(full) : edit ? openEditor(h, full) : download(full, e.name) }, icon(fileIcon(e, dir)), el('span', { textContent: e.name }));
    entries.set(e.name, { e, dir });
    const tr = el('tr', { className: dir ? 'isdir' : '' },
      el('td', {}, name),
      el('td', { className: 'num', textContent: dir ? '—' : humanSize(e.size) }),
      el('td', { textContent: fmtDate(e.mtime) }),
      el('td', { className: 'mono', textContent: rwx(e.type, e.mode) }),
      el('td', { className: 'acts' }, el('div', {},
        edit && iconBtn('edit', 'Modifier ' + e.name, () => openEditor(h, full)),
        !dir && iconBtn('download', 'Télécharger ' + e.name, () => download(full, e.name)),
        iconBtn('more', 'Actions pour ' + e.name, ev => menu(ev.currentTarget, fileMenu(e, dir))))));
    tr.dataset.name = e.name;
    return tr;
  }
  const action = async (op, body, done) => {
    try { await api(base + op, 'POST', body); toast(done, 'ok'); go(t.path); }
    catch (err) { toast(err.message, 'error'); }
  };
  function download(path, name) {
    el('a', { href: base + 'download?path=' + encodeURIComponent(path), download: name }).click();
    toast(`Téléchargement de ${name}`, 'info');
  }
  async function rename(from, name) {
    const to = await ask({ title: `Renommer ${name}`, detail: 'Saisissez un nouveau nom, ou un chemin pour le déplacer.', value: name, ok: 'Renommer' });
    if (to && to !== name) action('rename', { from, to: joinPath(t.path, to) }, `${name} renommé en ${to}`);
  }
  async function remove(path, name, dir) {
    if (await ask({ title: `Supprimer ${name} ?`, detail: dir ? 'Le dossier doit être vide. Cette action est définitive.' : 'Cette action est définitive.', ok: 'Supprimer', danger: true }))
      action('delete', { path }, `${name} supprimé`);
  }
  async function newFile() {
    const name = await ask({ title: 'Nouveau fichier', detail: 'Dans ' + t.path, value: '', ok: 'Créer et modifier' });
    if (!name) return;
    const full = joinPath(t.path, name);
    try { await api(base + 'create', 'POST', { path: full }); go(t.path); openEditor(h, full); }
    catch (err) { toast(err.message, 'error'); }
  }
  async function mkdir() {
    const name = await ask({ title: 'Nouveau dossier', detail: 'Dans ' + t.path, value: '', ok: 'Créer' });
    if (name) action('mkdir', { path: joinPath(t.path, name) }, `Dossier ${name} créé`);
  }
  async function move(from, name, dir) {
    const dest = await pickFolder(base, { title: `Déplacer ${name}`, from: t.path, moving: from, movingIsDir: dir });
    if (dest) action('rename', { from, to: joinPath(dest, name) }, `${name} déplacé vers ${dest}`);
  }
  // Opérations longues exécutées sur le serveur (compression, extraction) : notification suivie.
  async function remote(op, body, busyText, doneText) {
    const note = toast(busyText, 'info', { sticky: true });
    try { const r = await api(base + op, 'POST', body); note.done(doneText(r.path.split('/').pop())); go(t.path); }
    catch (err) { note.done(err.message, 'error'); }
  }
  const compress = (path, name, format) => remote('compress', { path, format }, `Compression de ${name}…`, out => `${out} créé`);
  const extract = (path, name) => remote('extract', { path }, `Extraction de ${name}…`, out => `${name} extrait dans ${out}/`);
  async function downloadArchive(path, name, format) {
    const url = `${base}archive?path=${encodeURIComponent(path)}&format=${format}`;
    try { await api(url + '&check=1'); } catch (err) { return toast(err.message, 'error'); }
    el('a', { href: url, download: `${name}.${format}` }).click();
    toast(`Préparation de ${name}.${format}…`, 'info');
  }
  function props(e, full, dir) {
    const type = dir ? 'Dossier' : e.type === 'l' ? 'Lien symbolique' : 'Fichier';
    ask({ title: e.name, ok: 'Fermer', info: true, detail: [
      `Type : ${type}${e.type === 'l' && dir ? ' vers un dossier' : ''}`,
      !dir && `Taille : ${humanSize(e.size)} (${e.size.toLocaleString('fr')} octets)`,
      `Modifié : ${fmtDate(e.mtime)}`,
      `Droits : ${rwx(e.type, e.mode)} (${e.mode.toString(8).padStart(3, '0')})`,
      `Chemin : ${full}`].filter(Boolean).join('\n') });
  }
  const ARCHIVE = /\.(zip|tar\.gz|tgz|tar\.xz|txz|tar\.bz2|tbz2?|tar)$/i;
  function fileMenu(e, dir) {
    const full = joinPath(t.path, e.name), n = e.name;
    return [
      !dir && editable(e) && { icon: 'edit', label: 'Modifier', run: () => openEditor(h, full) },
      dir ? { icon: 'folder', label: 'Ouvrir', run: () => go(full) } : { icon: 'download', label: 'Télécharger', run: () => download(full, n) },
      dir && safeCwd(full) && { icon: 'terminal', label: 'Ouvrir un terminal ici', run: () => open(h, full) },
      dir && { icon: 'download', label: 'Télécharger en archive', hint: '.zip', run: () => downloadArchive(full, n, 'zip') },
      dir && { icon: 'download', label: 'Télécharger en archive', hint: '.tar.gz', run: () => downloadArchive(full, n, 'tar.gz') },
      '-',
      { icon: 'archive', label: 'Compresser', hint: '.zip', run: () => compress(full, n, 'zip') },
      { icon: 'archive', label: 'Compresser', hint: '.tar.gz', run: () => compress(full, n, 'tar.gz') },
      !dir && ARCHIVE.test(n) && { icon: 'unarchive', label: 'Extraire ici', run: () => extract(full, n) },
      '-',
      { icon: 'rename', label: 'Renommer', run: () => rename(full, n) },
      { icon: 'arrow', label: 'Déplacer vers…', run: () => move(full, n, dir) },
      { icon: 'copy', label: 'Copier le chemin', run: () => copyText(full, 'Chemin copié') },
      { icon: 'info', label: 'Propriétés', run: () => props(e, full, dir) },
      '-',
      { icon: 'trash', label: 'Supprimer', danger: true, run: () => remove(full, n, dir) },
    ];
  }
  const folderMenu = () => [
    { icon: 'file-plus', label: 'Nouveau fichier', run: newFile },
    { icon: 'folder-plus', label: 'Nouveau dossier', run: mkdir },
    { icon: 'upload', label: 'Envoyer des fichiers', run: () => picker.click() },
    { icon: 'refresh', label: 'Actualiser', run: () => go(t.path) },
    '-',
    safeCwd(t.path) && { icon: 'terminal', label: 'Ouvrir un terminal ici', run: () => open(h, t.path) },
    t.path !== '/' && { icon: 'download', label: 'Télécharger ce dossier', hint: '.zip', run: () => downloadArchive(t.path, t.path.split('/').pop(), 'zip') },
    t.path !== '/' && { icon: 'download', label: 'Télécharger ce dossier', hint: '.tar.gz', run: () => downloadArchive(t.path, t.path.split('/').pop(), 'tar.gz') },
    { icon: 'copy', label: 'Copier le chemin', run: () => copyText(t.path, 'Chemin copié') },
  ];
  onContext(list, (target, x, y) => {
    if (!t.path) return false;
    const tr = target.closest('tr[data-name]'), it = tr && entries.get(tr.dataset.name);
    if (it) { tr.classList.add('ctx'); menu(null, fileMenu(it.e, it.dir), { x, y }, () => tr.classList.remove('ctx')); }
    else menu(null, folderMenu(), { x, y });
    return true;
  });
  list.addEventListener('scroll', closeMenu, { passive: true });

  // Envoi avec progression ; si le fichier existe, on demande avant de le remplacer.
  function upload(file, overwrite = false) {
    const dir = t.path, note = toast(`Envoi de ${file.name}`, 'info', { sticky: true, progress: true });
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${base}upload?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent(file.name)}&overwrite=${overwrite ? 1 : 0}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = e => { if (e.lengthComputable) note.progress(e.loaded / e.total); };
    xhr.onload = async () => {
      let msg = ''; try { msg = JSON.parse(xhr.responseText).error || ''; } catch {}
      if (xhr.status === 201) { note.done(`${file.name} envoyé`); if (t.path === dir) go(dir); }
      else if (xhr.status === 409) {
        note.close();
        if (await ask({ title: `Remplacer ${file.name} ?`, detail: `Un fichier du même nom existe déjà dans ${dir}.`, ok: 'Remplacer', danger: true })) upload(file, true);
      }
      else if (xhr.status === 401) { note.close(); sessionLost(); }
      else note.done(`${file.name} : ${msg || 'échec ' + xhr.status}`, 'error');
    };
    xhr.onerror = () => note.done(`${file.name} : connexion interrompue`, 'error');
    xhr.send(file);
  }
  const uploadAll = files => { if (t.path) [...files].forEach(f => upload(f)); };

  /* Recherche : « Ce dossier » (celui de la barre de chemin) ou « Tout le serveur » (depuis /, toute l'arborescence).
     « Ce dossier » choisi, la case « Sous-dossiers » (cochée d'office) apparaît : décochée, seul le dossier affiché est filtré.
     Sans choix, la saisie filtre le dossier affiché et Entrée cherche dans ce dossier et ses sous-dossiers. */
  let shown = 0, deep = null, searchSeq = 0, scope = null;           // scope : null (pas encore choisi), 'here' ou 'all'
  const sInput = el('input', { type: 'search', spellcheck: false, placeholder: 'Nom à chercher (ex. nginx, *.conf)', 'aria-label': 'Rechercher un fichier ou un dossier' });
  const sInfo = el('span', { className: 'fs-info', 'aria-live': 'polite' });
  const sHere = el('button', { type: 'button', 'aria-pressed': 'false', title: 'Le dossier affiché dans la barre de chemin' }, icon('folder'), el('span', { className: 'lbl', textContent: 'Ce dossier' }));
  const sAll = el('button', { type: 'button', 'aria-pressed': 'false', title: 'Tout le serveur, depuis la racine /' }, icon('server'), el('span', { className: 'lbl', textContent: 'Tout le serveur' }));
  const sSubBox = el('input', { type: 'checkbox', checked: true });
  const sSub = el('label', { className: 'fs-sub', hidden: true, title: 'Chercher aussi dans tous les sous-dossiers' }, sSubBox, el('span', { textContent: 'Sous-dossiers' }));
  const sGo = el('button', { type: 'button', className: 'btn sm primary', title: 'Chercher (Entrée)' }, icon('search'), el('span', { className: 'lbl', textContent: 'Chercher' }));
  const sScope = el('div', { className: 'fs-scope' });
  const sBar = el('div', { className: 'fsearch', hidden: true, role: 'search' },
    el('div', { className: 'fs-row' }, icon('search'), sInput, sInfo,
      el('div', { className: 'seg fs-seg', role: 'group', 'aria-label': 'Où chercher' }, sHere, sAll), sSub, sGo,
      iconBtn('x', 'Fermer la recherche (Échap)', () => endSearch(true), 'sm')),
    sScope);
  const scopeRoot = () => (scope === 'all' ? '/' : t.path);
  const withSub = () => scope !== 'here' || sSubBox.checked;          // « Tout le serveur » : toujours toute l'arborescence
  const filterOnly = () => scope === 'here' && !sSubBox.checked;   // dossier affiché seul : le filtre instantané suffit
  function whereText(p, subDir) {
    if (p === '/') return [el('span', { textContent: subDir ? 'tout le serveur' : '/ uniquement (sans les sous-dossiers)' })];
    return [el('code', { textContent: p }), el('span', { textContent: subDir ? ' et tous ses sous-dossiers' : ' uniquement' })];
  }
  function updateScope(r) {
    sHere.setAttribute('aria-pressed', scope === 'here'); sAll.setAttribute('aria-pressed', scope === 'all');
    sSub.hidden = scope !== 'here';
    sGo.hidden = filterOnly();
    const subDir = withSub(), p = scopeRoot() ?? '';
    const wider = r && r.path !== '/' && el('button', { type: 'button', className: 'fs-wider', textContent: 'Chercher sur tout le serveur',
      onclick: () => { scope = 'all'; updateScope(); deepSearch(); } });
    sScope.replaceChildren(...(r ? [el('span', { textContent: 'Résultats : ' }), ...whereText(r.path, !r.shallow), wider && el('span', { textContent: ' · ' }), wider].filter(Boolean)
      : filterOnly() ? [el('span', { textContent: 'Le texte filtre ' }), ...whereText(p, false)]
      : scope === 'all' ? [el('span', { textContent: 'Entrée cherche dans ' }), ...whereText(p, subDir)]
      : [el('span', { textContent: 'Le texte filtre ce dossier ; Entrée cherche dans ' }), ...whereText(p, subDir)]));
  }
  // Après un changement de choix : on relance si des résultats sont affichés, sinon on remet le filtre qui convient.
  function rescope() {
    updateScope();
    const q = sInput.value.trim();
    if (deep && q && !filterOnly()) return deepSearch();
    if (deep) { deep = null; ++searchSeq; busy(sGo, false); list.classList.remove('fs-wait'); return go(t.path, { keepSearch: true }); }
    if (scope === 'all') clearFilter(); else applyFilter();
  }
  function setScope(next) {
    if (scope === next) return sInput.focus();
    scope = next; rescope(); sInput.focus();
  }
  function clearFilter() {
    for (const tr of rows.querySelectorAll('tr[hidden]')) tr.hidden = false;
    rows.querySelector('tr.fs-none')?.remove(); sInfo.textContent = '';
  }
  function applyFilter() {
    const match = fileMatcher(sInput.value);
    let n = 0;
    for (const tr of rows.querySelectorAll('tr[data-name]')) { const ok = match(tr.dataset.name); tr.hidden = !ok; n += ok; }
    rows.querySelector('tr.fs-none')?.remove();
    if (!sInput.value.trim()) { sInfo.textContent = ''; return; }
    sInfo.textContent = `${n} sur ${shown}`;
    if (!n) rows.append(el('tr', { className: 'fs-none' }, el('td', { colSpan: 5 }, el('div', { className: 'fempty' }, icon('search'),
      el('span', { textContent: 'Rien de ce nom dans ce dossier' }),
      el('div', { className: 'fs-acts' },
        el('button', { type: 'button', className: 'btn sm', onclick: () => { scope = 'here'; sSubBox.checked = true; updateScope(); deepSearch(); } }, icon('folder'), el('span', { textContent: 'Chercher dans les sous-dossiers' })),
        t.path !== '/' && el('button', { type: 'button', className: 'btn sm', onclick: () => { scope = 'all'; sSubBox.checked = true; updateScope(); deepSearch(); } }, icon('server'), el('span', { textContent: 'Sur tout le serveur' })))))));
  }
  async function deepSearch() {
    const q = sInput.value.trim();
    if (!q || !t.path) return sInput.focus();
    if (q.includes('/')) return toast('Saisissez un nom, sans « / »', 'error');
    if (scope === null) { scope = 'here'; updateScope(); }           // Entrée sans choix : ce dossier, sous-dossiers compris
    if (filterOnly()) return applyFilter();
    const my = ++searchSeq, from = scopeRoot(), sub = withSub();
    busy(sGo, true); list.classList.add('fs-wait');   // l'ancien affichage, estompé, attend les résultats
    sInfo.textContent = 'Recherche…';
    say(`Recherche de « ${q} » ` + (from === '/' && sub ? 'sur tout le serveur…' : `dans ${from}${sub ? ' et ses sous-dossiers' : ' uniquement'}…`));
    try {
      const r = await api(`${base}search?path=${encodeURIComponent(from)}&q=${encodeURIComponent(q)}${sub ? '' : '&sub=0'}`);
      if (my !== searchSeq || sBar.hidden) return;
      deep = r; showResults(r);
    } catch (err) { if (my === searchSeq) { sInfo.textContent = ''; say(err.message, true); toast(err.message, 'error'); } }
    finally { if (my === searchSeq) { busy(sGo, false); list.classList.remove('fs-wait'); } }
  }
  function showResults(r) {
    r.results.sort(fileSorter(fsortGet()));
    updateScope(r);
    entries.clear();
    const rel = d => r.path === '/' ? d : d === r.path ? '.' : d.startsWith(r.path === '/' ? '/' : r.path + '/') ? d.slice(r.path === '/' ? 1 : r.path.length + 1) : d;
    rows.replaceChildren(...r.results.map(e => {
      const dir = e.type === 'd', edit = !dir && editable(e);
      const name = el('button', { type: 'button', className: 'fname', title: dir ? 'Ouvrir ce dossier' : edit ? 'Modifier' : 'Afficher dans son dossier',
        onclick: () => dir ? go(e.path) : edit ? openEditor(h, e.path) : reveal(e.dir, e.name) },
        icon(fileIcon(e, dir)), el('span', { className: 'fs-hit' }, el('span', { textContent: e.name }), el('small', { textContent: rel(e.dir) })));
      const tr = el('tr', { className: dir ? 'isdir' : '' }, el('td', {}, name),
        el('td', { className: 'num', textContent: dir ? '—' : humanSize(e.size) }), el('td', { textContent: fmtDate(e.mtime) }),
        el('td', { className: 'mono', textContent: rwx(e.type, e.mode) }),
        el('td', { className: 'acts' }, el('div', {},
          iconBtn('folder', 'Afficher dans son dossier', () => reveal(e.dir, e.name)),
          !dir && iconBtn('download', 'Télécharger ' + e.name, () => download(e.path, e.name)))));
      return tr;
    }));
    if (!r.results.length) rows.append(el('tr', {}, el('td', { colSpan: 5 }, el('div', { className: 'fempty' }, icon('search'),
      el('span', { textContent: `Aucun fichier ni dossier « ${r.query} »` }), el('span', { textContent: `Dans ${r.path} et ses sous-dossiers.` })))));
    const n = r.results.length, more = { results: 'premiers résultats seulement : précisez le nom', dirs: 'arrêtée après beaucoup de dossiers : lancez-la plus bas dans l’arborescence', time: 'arrêtée après 15 secondes : lancez-la plus bas dans l’arborescence' }[r.truncated];
    const slow = r.engine === 'sftp' && r.truncated ? ' · recherche lente (find indisponible sur la machine)' : '';
    sInfo.textContent = `${n} résultat${n > 1 ? 's' : ''}`;
    say(`${n} résultat${n > 1 ? 's' : ''} pour « ${r.query} » dans ${r.path}` + (r.dirs != null ? ` · ${r.dirs} dossier${r.dirs > 1 ? 's' : ''} parcouru${r.dirs > 1 ? 's' : ''}` : '')
      + (r.denied ? ` · ${r.denied} illisible${r.denied > 1 ? 's' : ''} (droits)` : '') + (more ? ` · ${more}` : '') + slow, !!more);
    list.scrollTop = 0;
  }
  // Ouvre le dossier d'un résultat et y repère l'élément.
  async function reveal(dir, name) {
    await go(dir);
    const tr = [...rows.querySelectorAll('tr[data-name]')].find(x => x.dataset.name === name);
    if (tr) { tr.classList.add('hit'); tr.scrollIntoView({ block: 'center' }); tr.querySelector('.fname')?.focus(); setTimeout(() => tr.classList.remove('hit'), 2400); }
  }
  function startSearch() {
    updateScope(); sBar.hidden = false; sInput.focus(); sInput.select();
  }
  function endSearch(refocus, reload = true) {
    if (sBar.hidden) return;
    ++searchSeq; busy(sGo, false); list.classList.remove('fs-wait');
    const hadResults = !!deep;
    sBar.hidden = true; sInput.value = ''; sInfo.textContent = ''; deep = null;
    if (hadResults && t.path && reload) go(t.path, { keepSearch: true });
    else { for (const tr of rows.querySelectorAll('tr[hidden]')) tr.hidden = false; rows.querySelector('tr.fs-none')?.remove(); if (t.path) say(`${shown} élément${shown > 1 ? 's' : ''}`); }
    if (refocus) list.focus();
  }
  sInput.oninput = () => {
    if (deep) { deep = null; ++searchSeq; busy(sGo, false); updateScope(); return go(t.path, { keepSearch: true }); }   // on retape : retour au dossier
    if (scope !== 'all') applyFilter();
  };
  sInput.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); deepSearch(); }
    if (e.key === 'Escape') { e.preventDefault(); endSearch(true); }
  };
  sGo.onclick = () => deepSearch();
  sHere.onclick = () => setScope('here');
  sAll.onclick = () => setScope('all');
  sSubBox.onchange = () => { rescope(); sInput.focus(); };
  t.openSearch = () => { select(t); startSearch(); };
  picker.onchange = () => { uploadAll(picker.files); picker.value = ''; };

  const openSftpGlassMenu = anchor => {
    const existing = document.querySelector('.bg-pop.sftp-bg-pop');
    document.querySelectorAll('.bg-pop').forEach(x => x.remove());
    if (existing) { anchor.setAttribute('aria-expanded', 'false'); return; }
    const curGlass = sftpGlassNow();
    const valEl = el('span', { className: 'bg-pop-val', textContent: `${curGlass} %` });
    const range = el('input', {
      type: 'range', min: '0', max: '100', step: '5', value: String(curGlass),
      'aria-label': 'Transparence SFTP',
      oninput: e => {
        const v = applySftpGlass(e.target.value);
        valEl.textContent = `${v} %`;
      },
    });
    const pop = el('div', { className: 'bg-pop sftp-bg-pop', role: 'dialog', 'aria-label': 'Transparence SFTP' },
      el('label', { className: 'bg-pop-row' },
        el('div', { className: 'bg-pop-lbl' }, el('span', { textContent: 'Transparence SFTP' }), valEl),
        range));
    document.body.append(pop);
    anchor.setAttribute('aria-expanded', 'true');
    const r = anchor.getBoundingClientRect();
    pop.style.top = Math.min(window.innerHeight - pop.offsetHeight - 10, r.bottom + 6) + 'px';
    pop.style.left = Math.max(10, Math.min(window.innerWidth - pop.offsetWidth - 10, r.right - pop.offsetWidth)) + 'px';
    const close = ev => {
      if (!pop.isConnected) { detach(); return; }
      if (!pop.contains(ev.target) && !anchor.contains(ev.target)) { pop.remove(); anchor.setAttribute('aria-expanded', 'false'); detach(); }
    };
    const onEsc = ev => { if (ev.key === 'Escape') { pop.remove(); anchor.setAttribute('aria-expanded', 'false'); detach(); } };
    const detach = () => { document.removeEventListener('click', close); document.removeEventListener('keydown', onEsc); };
    setTimeout(() => { document.addEventListener('click', close); document.addEventListener('keydown', onEsc); }, 0);
  };

  t.box = el('div', { className: 'filesbox' },
    el('div', { className: 'ftools' },
      iconBtn('up', 'Dossier parent', () => t.path && go(parentDir(t.path))),
      iconBtn('refresh', 'Actualiser', () => go(t.path)),
      crumbs, pathInput,
      iconBtn('search', 'Rechercher (Ctrl+F)', () => (sBar.hidden ? startSearch() : endSearch(true)), 'fs-btn'),
      iconBtn('sort', 'Trier', ev => sortMenu(ev.currentTarget), 'fsort-btn'),
      el('div', { className: 'btn-group', role: 'group', 'aria-label': 'Créer' },
        el('button', { type: 'button', className: 'btn sm', title: 'Nouveau fichier', onclick: newFile }, icon('file-plus'), el('span', { className: 'lbl', textContent: 'Fichier' })),
        el('button', { type: 'button', className: 'btn sm', title: 'Nouveau dossier', onclick: mkdir }, icon('folder-plus'), el('span', { className: 'lbl', textContent: 'Dossier' }))),
      el('button', { type: 'button', className: 'btn sm primary', title: 'Envoyer des fichiers (ou glissez-les dans la liste)', onclick: () => picker.click() }, icon('upload'), el('span', { className: 'lbl', textContent: 'Envoyer' })),
      iconBtn('settings', 'Transparence SFTP', ev => { ev.stopPropagation(); openSftpGlassMenu(ev.currentTarget); }, 'fs-glass'),
      picker, el('span', { className: 'tool-sep' }), iconBtn('x', 'Fermer l’explorateur', () => closeTab(t), 'tool-close')),
    sBar,
    list,
    el('div', { className: 'fbottom' }, count, info),
    el('div', { className: 'dropzone' }, icon('upload'), dropLabel));
  t.box.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); startSearch(); }
  });
  list.tabIndex = -1;
  t.box.ondragover = e => { e.preventDefault(); t.box.classList.add('drop'); };
  t.box.ondragleave = e => { if (!t.box.contains(e.relatedTarget)) t.box.classList.remove('drop'); };
  t.box.ondrop = e => { e.preventDefault(); t.box.classList.remove('drop'); uploadAll(e.dataTransfer.files); };
  addTab(t, 'Fichiers', 'folder');
  markSort();
  go(start);
}

