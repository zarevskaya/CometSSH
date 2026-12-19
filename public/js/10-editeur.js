/* ---------- Éditeur de texte (fichiers des machines, par SFTP) ----------
   CodeMirror n'est chargé qu'à l'ouverture du premier fichier : l'application reste légère pour qui ne s'en sert pas.
   Le serveur refuse les fichiers binaires ou trop gros, et signale si le fichier a changé ailleurs avant d'enregistrer. */
let editorLib = null;
function loadEditor() {
  return editorLib ??= new Promise((ok, ko) => {
    document.head.append(el('link', { rel: 'stylesheet', href: 'editor.css' }));
    const s = el('script', { src: 'editor.js' });
    s.onload = () => ok(window.CodeMirror);
    s.onerror = () => { editorLib = null; ko(new Error('Impossible de charger l’éditeur')); };
    document.head.append(s);
  });
}

const EDIT_MAX = 2 * 1024 * 1024;
const BINARY = /\.(pdf|exe|dll|so|o|a|bin|iso|img|qcow2|vmdk|dmg|deb|rpm|apk|jar|class|pyc|db|sqlite3?|mp[34]|m4a|mkv|avi|mov|webm|flac|wav|ogg|woff2?|ttf|otf|eot|docx?|xlsx?|pptx?|od[tsp]|kdbx|gpg)$/i;
// Fichier qu'on propose d'ouvrir dans l'éditeur (le serveur vérifie de toute façon le contenu).
const editable = e => e.size <= EDIT_MAX && !EXT.image.test(e.name) && !EXT.archive.test(e.name) && !BINARY.test(e.name);

// Langages : le premier dont le motif correspond au chemin l'emporte.
const LANGS = [
  { id: 'nginx', label: 'Nginx', mode: 'nginx', test: /nginx\/.+\.conf$|\/nginx\.conf$|\/sites-(available|enabled)\/|\/conf\.d\/.+\.conf$/i },
  { id: 'yaml', label: 'YAML', mode: 'yaml', test: /\.ya?ml$/i },
  { id: 'json', label: 'JSON', mode: { name: 'javascript', json: true }, test: /\.(json|jsonc|json5)$|\/\.(prettierrc|babelrc|eslintrc)$/i },
  { id: 'shell', label: 'Shell', mode: 'shell', test: /\.(sh|bash|zsh|ksh)$|\/\.(bashrc|zshrc|profile|bash_profile|bash_aliases|bash_logout)$/i },
  { id: 'ini', label: 'INI / conf', mode: 'properties',
    test: /\.(ini|conf|cfg|cnf|properties|env|service|timer|socket|mount|target|path|network|netdev|desktop)$|\/\.env(\.[\w-]+)?$|\/(fstab|hosts|crontab|sshd_config|ssh_config|environment|\.gitconfig)$/i },
  { id: 'docker', label: 'Dockerfile', mode: 'dockerfile', test: /\/(docker|container)file(\.[\w-]+)?$|\.dockerfile$/i },
  { id: 'toml', label: 'TOML', mode: 'toml', test: /\.toml$/i },
  { id: 'python', label: 'Python', mode: 'python', test: /\.pyw?$/i },
  { id: 'js', label: 'JavaScript', mode: 'javascript', test: /\.(m?js|cjs|jsx)$/i },
  { id: 'ts', label: 'TypeScript', mode: { name: 'javascript', typescript: true }, test: /\.tsx?$/i },
  { id: 'html', label: 'HTML', mode: 'htmlmixed', test: /\.(html?|vue|svelte)$/i },
  { id: 'xml', label: 'XML', mode: 'xml', test: /\.(xml|svg|plist|xsd|xsl|xaml)$/i },
  { id: 'css', label: 'CSS', mode: 'css', test: /\.css$/i },
  { id: 'scss', label: 'SCSS', mode: 'text/x-scss', test: /\.(scss|less)$/i },
  { id: 'md', label: 'Markdown', mode: 'markdown', test: /\.(md|markdown|mdx)$/i },
  { id: 'sql', label: 'SQL', mode: 'sql', test: /\.sql$/i },
  { id: 'lua', label: 'Lua', mode: 'lua', test: /\.lua$/i },
  { id: 'go', label: 'Go', mode: 'go', test: /\.go$/i },
  { id: 'rust', label: 'Rust', mode: 'rust', test: /\.rs$/i },
  { id: 'ruby', label: 'Ruby', mode: 'ruby', test: /\.rb$|\/(Gemfile|Rakefile)$/i },
  { id: 'c', label: 'C / C++', mode: 'text/x-c++src', test: /\.(c|h|cc|cpp|cxx|hpp|ino)$/i },
  { id: 'java', label: 'Java', mode: 'text/x-java', test: /\.(java|kt|gradle)$/i },
  { id: 'diff', label: 'Diff', mode: 'diff', test: /\.(diff|patch)$/i },
  { id: 'text', label: 'Texte brut', mode: null, test: null },
];
function detectLang(path, text) {
  const byPath = LANGS.find(l => l.test?.test(path));
  if (byPath) return byPath;
  const first = text.slice(0, 120).split('\n')[0];
  if (/^#!.*\b(ba|z|k|da)?sh\b/.test(first)) return LANGS.find(l => l.id === 'shell');
  if (/^#!.*python/.test(first)) return LANGS.find(l => l.id === 'python');
  if (/^#!.*node/.test(first)) return LANGS.find(l => l.id === 'js');
  if (/^\s*[{[]/.test(text) && /[}\]]\s*$/.test(text)) { try { JSON.parse(text); return LANGS.find(l => l.id === 'json'); } catch {} }
  return LANGS.at(-1);
}
// Indentation du fichier : tabulations, ou espaces (2, 4…) d'après les lignes indentées.
function detectIndent(text) {
  let tabCount = 0, spaces = 0; const widths = {};
  for (const line of text.split('\n', 2000)) {
    if (line[0] === '\t') tabCount++;
    else { const m = /^( +)\S/.exec(line); if (m) { spaces++; widths[m[1].length] = (widths[m[1].length] || 0) + 1; } }
  }
  if (tabCount > spaces) return { tabs: true, size: 4 };
  const size = [2, 4, 8, 3].find(w => (widths[w] || 0) > 0 && Object.entries(widths).every(([k, n]) => k % w === 0 || n < 2)) || 2;
  return { tabs: false, size };
}
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Une modification non enregistrée : le navigateur demande confirmation avant de quitter la page.
addEventListener('beforeunload', e => { if (tabs.some(t => t.dirty)) { e.preventDefault(); e.returnValue = ''; } });

async function openEditor(h, path) {
  const already = tabs.find(t => t.kind === 'edit' && t.hostId === h.id && t.path === path);
  if (already) return select(already);
  touch(h);
  const base = `/api/sftp/${encodeURIComponent(h.id)}/`, name = path.split('/').pop(), dir = parentDir(path);
  const t = { kind: 'edit', hostId: h.id, path, dirty: false };
  let cm = null, version = null, savedGen = 0, saving = false, eol = '\n', lang = LANGS.at(-1), size = 0;

  /* Barre d'outils */
  // Bouton discret « ✓ Enregistré » tant que rien n'a changé ; à la couleur du thème dès qu'il y a quelque chose à enregistrer.
  const saveIco = icon('check'), saveLbl = el('span', { className: 'lbl', textContent: 'Enregistré' });
  const saveBtn = el('button', { type: 'button', className: 'btn sm ed-save', title: 'Enregistrer (Ctrl S)', disabled: true, onclick: () => save() },
    saveIco, saveLbl, el('kbd', { textContent: /Mac|iP/.test(navigator.platform) ? '⌘S' : 'Ctrl S' }));
  const wrapBtn = iconBtn('wrap', 'Retour à la ligne automatique', () => setWrap(!cm.getOption('lineWrapping')));
  const where = el('div', { className: 'ed-path', title: `${h.name} : ${path}` },
    icon('code'), el('span', { className: 'ed-host', textContent: h.name }), el('span', { className: 'ed-dir', textContent: dir === '/' ? '/' : dir + '/' }),
    el('span', { className: 'ed-name', textContent: name }), el('span', { className: 'ed-mod', title: 'Modifications non enregistrées' }));
  const toolbar = el('div', { className: 'ftools ed-tools' }, where, el('span', { className: 'spacer' }),
    iconBtn('search', 'Rechercher (Ctrl F)', () => openFind(false)), wrapBtn,
    iconBtn('more', 'Plus d’actions', ev => menu(ev.currentTarget, moreMenu())), saveBtn,
    el('span', { className: 'tool-sep' }), iconBtn('x', 'Fermer l’éditeur', () => closeTab(t), 'tool-close'));

  /* Barre de recherche et de remplacement */
  const findIn = el('input', { type: 'search', placeholder: 'Rechercher', spellcheck: false, 'aria-label': 'Rechercher' });
  const replIn = el('input', { placeholder: 'Remplacer par', spellcheck: false, 'aria-label': 'Remplacer par' });
  const findCount = el('span', { className: 'ed-count' });
  const toggle = (label, title) => { const b = el('button', { type: 'button', className: 'ed-opt', textContent: label, title }); b.setAttribute('aria-pressed', 'false');
    b.onclick = () => { b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'); runFind(); }; return b; };
  const caseBtn = toggle('Aa', 'Respecter la casse'), reBtn = toggle('.*', 'Expression régulière');
  const replRow = el('div', { className: 'ed-row' }, replIn,
    el('button', { type: 'button', className: 'btn sm', textContent: 'Remplacer', onclick: () => replaceOne() }),
    el('button', { type: 'button', className: 'btn sm', textContent: 'Tout remplacer', onclick: () => replaceAll() }));
  const findBar = el('div', { className: 'ed-find', hidden: true },
    el('div', { className: 'ed-row' }, findIn, caseBtn, reBtn, findCount,
      iconBtn('up', 'Précédent (Maj Entrée)', () => findStep(-1), 'sm'), iconBtn('down', 'Suivant (Entrée)', () => findStep(1), 'sm'),
      iconBtn('x', 'Fermer (Échap)', closeFind, 'sm')),
    replRow);

  /* Zone d'édition et barre d'état */
  const area = el('div', { className: 'ed-area' }, el('div', { className: 'ed-loading' }, el('span', { className: 'spin' }), el('span', { textContent: `Ouverture de ${name}…` })));
  const stPos = el('span'), stIndent = el('button', { type: 'button', className: 'ed-st', title: 'Changer l’indentation' }), stEol = el('span'), stSize = el('span');
  const langSel = el('select', { className: 'ed-st', title: 'Langage (coloration)', 'aria-label': 'Langage' }, ...LANGS.map(l => el('option', { value: l.id, textContent: l.label })));
  const statusBar = el('div', { className: 'fbottom ed-status' }, stPos, el('span', { className: 'spacer' }), stIndent, stEol, el('span', { textContent: 'UTF-8' }), stSize, langSel);

  t.box = el('div', { className: 'filesbox edbox' }, toolbar, findBar, area, statusBar);
  t.onShow = () => { if (cm) { cm.refresh(); setTimeout(() => cm.focus(), 0); } };
  t.onResize = () => cm?.refresh();
  t.canClose = async () => !t.dirty || ask({ title: `Fermer ${name} sans enregistrer ?`, detail: 'Vos modifications seront perdues.', ok: 'Fermer sans enregistrer', danger: true });
  addTab(t, name, 'code');
  t.tab.querySelector('.tl').title = `${h.name} : ${path}`;

  // Raccourcis valables partout dans l'onglet (barre d'outils, recherche…), pas seulement dans le texte.
  t.box.addEventListener('keydown', e => {
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && k === 's') { e.preventDefault(); save(); }
    else if (mod && k === 'f' && cm) { e.preventDefault(); openFind(false); }
    else if (mod && k === 'h' && cm) { e.preventDefault(); openFind(true); }
  });

  function fail(err) {
    const big = err.data?.tooBig || err.data?.binary;
    area.replaceChildren(el('div', { className: 'fempty' }, icon(big ? 'file' : 'alert'), el('span', { textContent: err.message }),
      el('div', { className: 'row-end' },
        big && button('download', 'Télécharger', download),
        button('refresh', 'Réessayer', () => { area.replaceChildren(el('div', { className: 'ed-loading' }, el('span', { className: 'spin' }))); start(); }))));
  }
  function download() { el('a', { href: base + 'download?path=' + encodeURIComponent(path), download: name }).click(); }

  async function start() {
    let CM, data;
    try { [CM, data] = await Promise.all([loadEditor(), api(base + 'read?path=' + encodeURIComponent(path))]); }
    catch (err) { return fail(err); }
    if (!t.box.isConnected) return;                          // onglet fermé pendant le chargement
    version = data.version; size = data.size;
    eol = data.content.includes('\r\n') ? '\r\n' : '\n';
    lang = detectLang(path, data.content);
    const ind = detectIndent(data.content);
    area.replaceChildren();
    cm = CM(area, {
      value: data.content, mode: lang.mode, theme: 'bastion', lineNumbers: true, styleActiveLine: true, matchBrackets: true,
      autoCloseBrackets: true, indentUnit: ind.size, tabSize: ind.tabs ? 4 : ind.size, indentWithTabs: ind.tabs,
      lineWrapping: store.get('editWrap', false), spellcheck: false, autocorrect: false, autocapitalize: false, viewportMargin: 40,
      extraKeys: {
        'Ctrl-S': () => save(), 'Cmd-S': () => save(),
        'Ctrl-F': () => openFind(false), 'Cmd-F': () => openFind(false), 'Ctrl-H': () => openFind(true), 'Cmd-Alt-F': () => openFind(true),
        'Ctrl-G': () => goToLine(), 'Cmd-G': () => goToLine(), 'Ctrl-/': c => c.toggleComment(), 'Cmd-/': c => c.toggleComment(),
        Tab: c => c.somethingSelected() ? c.indentSelection('add')
          : c.replaceSelection(c.getOption('indentWithTabs') ? '\t' : ' '.repeat(c.getOption('indentUnit')), 'end'),
        'Shift-Tab': c => c.indentSelection('subtract'),
        Esc: () => { if (!findBar.hidden) closeFind(); },
      },
    });
    savedGen = cm.changeGeneration(true);
    cm.on('changes', markDirty);
    cm.on('cursorActivity', showPos);
    langSel.value = lang.id;
    setWrap(cm.getOption('lineWrapping'), false);
    showPos(); showIndent(); showSize();
    stEol.textContent = eol === '\r\n' ? 'CRLF' : 'LF';
    stEol.title = eol === '\r\n' ? 'Fins de ligne Windows : conservées à l’enregistrement' : 'Fins de ligne Unix';
    if (!t.box.hidden) { cm.refresh(); cm.focus(); }
  }

  function markDirty(force = false) {
    const dirty = !cm.isClean(savedGen);
    if (dirty === t.dirty && !force) return;
    t.dirty = dirty;
    t.box.classList.toggle('dirty', dirty);
    if (dirty) t.tab.dataset.state = 'dirty'; else delete t.tab.dataset.state;
    refreshGroups();
    saveBtn.disabled = !dirty || saving;
    saveLbl.textContent = dirty ? 'Enregistrer' : 'Enregistré';
    saveIco.firstChild.setAttribute('href', dirty ? '#i-save' : '#i-check');
  }
  function showPos() {
    const c = cm.getCursor(), sel = cm.getSelection().length;
    stPos.textContent = `Ligne ${c.line + 1}, colonne ${c.ch + 1}` + (sel ? ` · ${sel} sélectionné${sel > 1 ? 's' : ''}` : '');
  }
  function showIndent() { stIndent.textContent = cm.getOption('indentWithTabs') ? 'Tabulations' : `Espaces : ${cm.getOption('indentUnit')}`; }
  function showSize() { stSize.textContent = humanSize(size); }
  function setWrap(on, remember = true) {
    cm.setOption('lineWrapping', on); wrapBtn.setAttribute('aria-pressed', on);
    if (remember) store.set('editWrap', on);
  }
  langSel.onchange = () => { lang = LANGS.find(l => l.id === langSel.value); cm.setOption('mode', lang.mode); cm.focus(); };
  stIndent.onclick = ev => menu(ev.currentTarget, [
    ...[2, 4, 8].map(n => ({ label: `Espaces : ${n}`, run: () => setIndent(false, n) })),
    { label: 'Tabulations', run: () => setIndent(true, 4) },
  ]);
  function setIndent(useTabs, n) {
    cm.setOption('indentWithTabs', useTabs); cm.setOption('indentUnit', n); cm.setOption('tabSize', n);
    showIndent(); cm.focus();
  }

  async function save(force = false) {
    if (!cm || saving || (!t.dirty && !force)) return;
    saving = true; busy(saveBtn, true);
    const gen = cm.changeGeneration(true), text = cm.getValue(eol);   // fins de ligne d'origine conservées
    let conflict = null;
    try {
      const url = `${base}save?path=${encodeURIComponent(path)}&version=${encodeURIComponent(version)}${force ? '&force=1' : ''}`;
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: text });
      const data = await r.json().catch(() => ({}));
      if (r.status === 401 && !data.error) return sessionLost();
      if (r.status === 409 && data.conflict) conflict = data.error;
      else if (!r.ok) throw new Error(data.error || 'Erreur ' + r.status);
      else { version = data.version; size = data.size; savedGen = gen; showSize(); toast(`${name} enregistré`, 'ok'); }
    } catch (err) { toast(`${name} : ${err.message}`, 'error'); }
    finally { saving = false; busy(saveBtn, false); markDirty(true); }
    if (conflict && await ask({ title: `${name} a changé sur le serveur`, ok: 'Écraser', danger: true,
      detail: `${conflict}. Enregistrer quand même votre version ? Les modifications faites sur le serveur seront perdues. Pour les garder, copiez votre texte puis utilisez « Recharger depuis le serveur ».` }))
      save(true);
  }
  async function reload() {
    if (t.dirty && !await ask({ title: `Recharger ${name} ?`, detail: 'Vos modifications non enregistrées seront perdues.', ok: 'Recharger', danger: true })) return;
    try {
      const data = await api(base + 'read?path=' + encodeURIComponent(path));
      const pos = cm.getCursor(), scroll = cm.getScrollInfo();
      version = data.version; size = data.size; eol = data.content.includes('\r\n') ? '\r\n' : '\n';
      cm.setValue(data.content); cm.clearHistory(); savedGen = cm.changeGeneration(true);
      cm.setCursor(pos); cm.scrollTo(scroll.left, scroll.top);
      markDirty(true); showSize(); toast(`${name} rechargé`, 'ok');
    } catch (err) { toast(err.message, 'error'); }
  }
  async function goToLine() {
    const v = await ask({ title: 'Aller à la ligne', detail: `1 à ${cm.lineCount()}`, value: String(cm.getCursor().line + 1), ok: 'Aller' });
    const n = parseInt(v, 10);
    if (n > 0) { cm.setCursor(Math.min(n, cm.lineCount()) - 1, 0); cm.scrollIntoView(null, cm.getScrollInfo().clientHeight / 3); }
    cm.focus();
  }
  const moreMenu = () => [
    { icon: 'refresh', label: 'Recharger depuis le serveur', run: reload },
    { icon: 'arrow', label: 'Aller à la ligne…', hint: 'Ctrl G', run: goToLine },
    { icon: 'download', label: 'Télécharger', run: download },
    { icon: 'copy', label: 'Copier le chemin', run: () => copyText(path, 'Chemin copié') },
    '-',
    { icon: 'folder', label: 'Ouvrir le dossier', run: () => openFiles(h, dir) },
    safeCwd(dir) && { icon: 'terminal', label: 'Ouvrir un terminal ici', run: () => open(h, dir) },
  ];

  /* Recherche */
  let overlay = null;
  const caseOn = () => caseBtn.getAttribute('aria-pressed') === 'true', reOn = () => reBtn.getAttribute('aria-pressed') === 'true';
  function query() {
    const q = findIn.value;
    if (!q) return null;
    try { return new RegExp(reOn() ? q : escapeRe(q), caseOn() ? 'g' : 'gi'); } catch { return false; }
  }
  function openFind(withReplace) {
    if (!cm) return;
    if (findBar.hidden) replRow.hidden = !withReplace;   // Ctrl F : recherche seule ; Ctrl H : avec remplacement
    else if (withReplace) replRow.hidden = false;
    findBar.hidden = false;
    const sel = cm.getSelection();
    if (sel && !sel.includes('\n')) findIn.value = sel;
    findIn.focus(); findIn.select(); runFind(false);
    cm.refresh();
  }
  function closeFind() {
    findBar.hidden = true;
    if (overlay) { cm.removeOverlay(overlay); overlay = null; }
    cm.refresh(); cm.focus();
  }
  function highlight(re) {
    if (overlay) cm.removeOverlay(overlay);
    overlay = re && { token(stream) {
      re.lastIndex = stream.pos;
      const m = re.exec(stream.string);
      if (m && m.index === stream.pos) { if (m[0].length) { stream.pos += m[0].length; return 'searching'; } stream.next(); return null; }
      if (m) stream.pos = m.index; else stream.skipToEnd();
      return null;
    } };
    if (overlay) cm.addOverlay(overlay);
  }
  function matches(re, limit = 10000) {
    const out = []; let n = 0;
    cm.eachLine(line => {
      if (out.length >= limit) return true;
      re.lastIndex = 0; let m;
      while ((m = re.exec(line.text)) && out.length < limit) {
        if (!m[0].length) { re.lastIndex++; continue; }
        out.push({ line: n, ch: m.index, len: m[0].length });
      }
      n++;
    });
    return out;
  }
  function countFind() {
    const re = query();
    findIn.classList.toggle('bad', re === false);
    if (!re) { findCount.textContent = re === false ? 'Expression invalide' : ''; return []; }
    const all = matches(re), from = cm.getCursor('from');
    const i = all.findIndex(m => m.line === from.line && m.ch === from.ch);
    findCount.textContent = all.length ? `${i >= 0 ? i + 1 : '–'} / ${all.length}${all.length >= 10000 ? '+' : ''}` : 'Aucun résultat';
    findCount.classList.toggle('none', !all.length);
    return all;
  }
  function runFind(move = true) {
    const re = query();
    highlight(re || null);
    if (re && move) findStep(1, true); else countFind();
  }
  function findStep(dir, fromStart = false) {
    const re = query(); if (!re) return countFind();
    const all = countFind(); if (!all.length) return;
    const c = fromStart ? cm.getCursor('from') : dir > 0 ? cm.getCursor('to') : cm.getCursor('from');
    const after = m => m.line > c.line || (m.line === c.line && m.ch >= c.ch);
    const before = m => m.line < c.line || (m.line === c.line && m.ch < c.ch);
    const m = dir > 0 ? all.find(after) || all[0] : all.findLast(before) || all.at(-1);
    cm.setSelection({ line: m.line, ch: m.ch }, { line: m.line, ch: m.ch + m.len });
    cm.scrollIntoView({ from: { line: m.line, ch: m.ch }, to: { line: m.line, ch: m.ch + m.len } }, 80);
    countFind();
  }
  // Texte de remplacement : avec une expression régulière, $1, $2… reprennent les groupes.
  const replacement = (re, text) => reOn() ? text.replace(new RegExp(re.source, re.flags.replace('g', '')), replIn.value) : replIn.value;
  function replaceOne() {
    const re = query(); if (!re) return;
    const sel = cm.getSelection(), whole = new RegExp(`^(?:${re.source})$`, re.flags.replace('g', ''));
    if (sel && whole.test(sel)) cm.replaceSelection(replacement(re, sel), 'end');
    findStep(1);
  }
  function replaceAll() {
    const re = query(); if (!re) return;
    const all = matches(re, Infinity);
    if (!all.length) return toast('Aucun résultat', 'info');
    cm.operation(() => {
      for (const m of all.reverse()) {
        const from = { line: m.line, ch: m.ch }, to = { line: m.line, ch: m.ch + m.len };
        cm.replaceRange(replacement(re, cm.getRange(from, to)), from, to);
      }
    });
    toast(`${all.length} remplacement${all.length > 1 ? 's' : ''}`, 'ok');
    countFind();
  }
  findIn.oninput = () => runFind();
  findIn.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
    if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
  };
  replIn.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); (e.ctrlKey || e.metaKey) ? replaceAll() : replaceOne(); }
    if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
  };

  start();
  return t;
}
