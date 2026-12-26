/* ---------- Terminal ---------- */
const MONO = '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const MONO_FALLBACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
let monoReady = false;
const monoLoad = (document.fonts?.load('400 13px "Geist Mono"') || Promise.resolve()).then(() => { monoReady = true; }, () => {});
const termTheme = () => {
  const css = getComputedStyle(document.documentElement), v = k => css.getPropertyValue(k).trim();
  const solid = v('--term') || THEME.background, bg = glassTerm(solid);
  return { ...THEME, background: bg, cursorAccent: solid, cursor: v('--b1') || THEME.cursor, selectionBackground: `rgba(${v('--acc-rgb') || '87,173,135'},.3)` };
};
const THEME = {
  background: '#0b0b0e', foreground: '#e4e4e7', cursor: '#6cc19b', cursorAccent: '#0b0b0e',
  selectionBackground: 'rgba(87,173,135,.3)', black: '#27272a', red: '#f4626a', green: '#3ecf8e', yellow: '#f5b041',
  blue: '#6ea8fe', magenta: '#c792ea', cyan: '#56d4dd', white: '#d4d4d8', brightBlack: '#5b5b66', brightRed: '#ff8a8f',
  brightGreen: '#6ee7b7', brightYellow: '#fcd34d', brightBlue: '#93c5fd', brightMagenta: '#ddb6f2', brightCyan: '#8be9f0', brightWhite: '#fafafa',
};
function copyText(text, done = 'Sélection copiée') {
  if (!text) return;
  const fallback = () => {
    const ta = el('textarea', { value: text });
    document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  };
  // L'API presse-papiers n'existe qu'en HTTPS ou sur localhost.
  (navigator.clipboard ? navigator.clipboard.writeText(text).catch(fallback) : Promise.resolve(fallback()))
    .then(() => toast(done, 'ok'));
}
// Recherche dans le terminal (historique compris) : surlignage de toutes les occurrences, « 3 / 12 », casse au choix.
function searchBar(t) {
  const input = el('input', { type: 'search', placeholder: 'Rechercher dans le terminal', spellcheck: false, 'aria-label': 'Rechercher dans le terminal' });
  const counter = el('span', { className: 'fcount', 'aria-live': 'polite' });
  let cased = false;
  const caseBtn = el('button', { type: 'button', className: 'ib sm fcase', textContent: 'Aa', title: 'Respecter les majuscules', 'aria-pressed': 'false' });
  const deco = () => {
    const acc = getComputedStyle(document.documentElement).getPropertyValue('--acc').trim() || '#57ad87';
    return { matchBackground: '#3a3a42', matchBorder: '#55555f', matchOverviewRuler: '#8a8a93', activeMatchBackground: acc, activeMatchColorOverviewRuler: acc };
  };
  const find = back => {
    const v = input.value;
    if (!v) { t.search.clearDecorations(); counter.textContent = ''; input.classList.remove('miss'); return; }
    const opts = { caseSensitive: cased, decorations: deco() };
    const ok = back ? t.search.findPrevious(v, opts) : t.search.findNext(v, opts);
    input.classList.toggle('miss', !ok);
    if (!ok) counter.textContent = 'Aucun';
  };
  t.search.onDidChangeResults(({ resultIndex, resultCount }) => {
    if (!input.value) return;
    counter.textContent = !resultCount ? 'Aucun' : resultIndex < 0 ? `${resultCount}+` : `${resultIndex + 1} / ${resultCount}`;
  });
  caseBtn.onclick = () => { cased = !cased; caseBtn.setAttribute('aria-pressed', cased); caseBtn.classList.toggle('on', cased); t.term.clearSelection(); find(false); input.focus(); };
  const close = () => { bar.hidden = true; t.search.clearDecorations(); t.term.clearSelection(); counter.textContent = ''; t.term.focus(); };
  input.oninput = () => { t.term.clearSelection(); find(false); };
  input.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); find(e.shiftKey); }
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  };
  const bar = el('div', { className: 'find', hidden: true, role: 'search' }, input, counter, caseBtn,
    iconBtn('up', 'Précédent (Maj+Entrée)', () => find(true), 'sm'),
    iconBtn('down', 'Suivant (Entrée)', () => find(false), 'sm'),
    iconBtn('x', 'Fermer (Échap)', close, 'sm'));
  bar.open = () => { bar.hidden = false; input.select(); input.focus(); if (input.value) find(false); };
  return bar;
}
/* Un terminal reprend son shell après un rechargement ou une coupure : le serveur le garde ouvert 2 minutes,
   avec ses dernières sorties. « shell » = identifiant donné par le serveur ; « received » = octets déjà affichés. */
// Un nom de dossier vient du serveur distant : avec un caractère de contrôle (invisible), on n'y ouvre pas de terminal.
function safeCwd(p) { return typeof p === 'string' && !/[\x00-\x1f\x7f-\x9f]/.test(p); }
function openTermBgMenu(anchor) {
  const curBg = termBgNow(), curGlass = sshGlassNow();
  const sel = el('select', { className: 'bg-pop-sel', 'aria-label': 'Fond du terminal SSH', onchange: e => applyTermBg(e.target.value) },
    ...TERM_BGS.map(([k, lbl]) => el('option', { value: k, textContent: lbl, selected: k === curBg })));
  const valEl = el('span', { className: 'bg-pop-val', textContent: `${curGlass} %` });
  const range = el('input', { type: 'range', min: '0', max: '100', step: '5', value: String(curGlass), 'aria-label': 'Transparence du terminal SSH',
    oninput: e => { valEl.textContent = `${applySshGlass(e.target.value)} %`; } });
  const rows = [el('label', { className: 'bg-pop-row' }, el('span', { textContent: 'Fond SSH' }), sel)];
  if (!antiCoil()) {
    rows.push(el('label', { className: 'bg-pop-row' }, el('div', { className: 'bg-pop-lbl' }, el('span', { textContent: 'Transparence SSH' }), valEl), range));
    const animSw = el('input', { type: 'checkbox', className: 'switch', role: 'switch', checked: sshAnimNow(), 'aria-label': 'Animation de fond dans SSH',
      onchange: () => {
        applySshAnim(animSw.checked);
        const g = sshGlassNow();
        range.value = String(g);
        valEl.textContent = `${g} %`;
      } });
    rows.push(el('label', { className: 'bg-pop-row bg-pop-toggle' }, el('span', { textContent: 'Animation de fond' }), animSw));
  }
  openBgPopover(anchor, 'ssh-bg-pop', 'Apparence du terminal SSH', rows);
}
function open(h, cwd = '', { shell = null, label = null } = {}) {
  if (cwd && !safeCwd(cwd)) { toast('Ce nom de dossier contient des caractères invisibles : terminal ouvert dans le dossier personnel.', 'error'); cwd = ''; }
  touch(h);
  const screen = el('div', { className: 'xt' }), box = el('div', { className: 'term' }, screen);
  $('#terms').append(box);
  const term = new Terminal({ cursorBlink: !antiCoil(), fontSize: 13, lineHeight: 1.2, scrollback: 5000, theme: termTheme(), allowTransparency: true, allowProposedApi: true,   // surlignage de la recherche
    fontFamily: monoReady ? MONO : MONO_FALLBACK });
  const fit = new FitAddon.FitAddon(), search = new SearchAddon.SearchAddon();
  term.loadAddon(fit); term.loadAddon(search); term.open(screen); fit.fit();
  const t = { kind: 'term', hostId: h.id, box, term, fit, search, ws: null, closed: false, cwd, shellId: shell, received: 0, wantLabel: label };
  if (!monoReady) monoLoad.then(() => { if (!t.closed) { term.options.fontFamily = MONO; fit.fit(); } });
  t.bar = searchBar(t); box.append(t.bar);
  t.openSearch = () => { select(t); t.bar.open(); };

  /* Détection d'une invite de mot de passe locale (sudo, su, password…) : si ce serveur a un mot de passe enregistré,
     propose un bouton de confirmation pour le coller (injecté côté serveur, jamais envoyé au navigateur).
     Exclut les demandes de passphrase de clé et les invites ssh vers un autre hôte (user@autre:). */
  const PW_RE = /^(?:\[sudo\]\s*)?(?:password|mot de passe)(?:\s+(?:(?:for|pour|de)\s+|d['’])[^\n:]+)?\s*:\s*$/i;
  const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let tail = '', pwDismissed = false, pwPromptActive = false, pwTyped = false, skipReplayUntil = 0;
  const hostNow = () => hosts.find(x => x.id === h.id) || h;
  const pwKind = () => { const hn = hostNow(); return hn?.hasSudoPassword ? 'sudo' : hn?.hasPassword ? 'ssh' : null; };
  const pwTxt = el('span', { className: 'pw-pop-txt' });
  const showPwBar = () => {
    const k = pwKind(); if (!k) return;
    pwTyped = false;
    pwTxt.textContent = k === 'sudo' ? `Mot de passe sudo pour ${h.name} ?` : `Mot de passe SSH pour ${h.name} ?`;
    pwBar.hidden = false;
  };
  const pastePw = () => {
    if (t.ws?.readyState !== 1) return toast('Terminal déconnecté : reconnectez-le d’abord', 'error');
    pwBar.hidden = true; pwDismissed = true; pwPromptActive = false; pwTyped = false; tail = '';
    send({ t: 'pw' });
    term.focus();
  };
  const pwBar = el('div', { className: 'pw-pop', hidden: true, role: 'dialog', 'aria-label': `Coller le mot de passe pour ${h.name}` },
    icon('key'),
    pwTxt,
    el('button', { type: 'button', className: 'btn sm primary', onclick: pastePw },
      'Coller le mot de passe ', el('kbd', { textContent: 'Entrée' })),
    iconBtn('x', 'Ignorer', () => { pwBar.hidden = true; pwDismissed = true; term.focus(); }, 'sm'));
  box.append(pwBar);
  const checkPwPrompt = buf => {
    if (!pwKind() || Date.now() < skipReplayUntil) return;
    const chunk = decoder.decode(buf, { stream: true }).replace(ANSI_RE, '').replace(/\r/g, '\n');
    if (!chunk) return;
    if (chunk.includes('\n')) pwDismissed = false;
    tail = (tail + chunk).slice(-256);
    const lastLine = tail.split('\n').pop().trim();
    if (PW_RE.test(lastLine)) {
      pwPromptActive = true;
      if (!pwDismissed && pwBar.hidden) showPwBar();
    } else if (chunk.includes('\n')) {
      pwPromptActive = false;
      if (!pwBar.hidden) pwBar.hidden = true;
    }
  };

  const send = m => t.ws?.readyState === 1 && t.ws.send(JSON.stringify(m));
  const connect = async () => {
    if (t.ws && t.ws.readyState < 2) return;            // déjà en cours ou ouvert
    if (t.ws) {
      try { await api('/api/me'); } catch { return; }  // session expirée : l'écran de connexion s'affiche
      term.write('\r\n\x1b[90mReconnexion…\x1b[0m\r\n');
    }
    setState(t, 'wait');
    const q = new URLSearchParams({ host: h.id, cols: term.cols, rows: term.rows });
    if (cwd) q.set('cwd', cwd);
    const resuming = t.shellId;
    if (resuming) { q.set('resume', t.shellId); q.set('since', t.received); }
    const ws = t.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?${q}`);
    ws.binaryType = 'arraybuffer';
    ws.onmessage = e => {
      if (typeof e.data !== 'string') {
        const buf = new Uint8Array(e.data);
        t.received += buf.byteLength;
        checkPwPrompt(buf);
        return term.write(buf);
      }
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'pw-err') { pwDismissed = false; toast(m.msg || 'Aucun mot de passe enregistré pour ce serveur', 'error'); return; }
      if (m.t === 'pw-ok') { toast(m.kind === 'sudo' ? 'Mot de passe sudo collé' : 'Mot de passe SSH collé', 'ok'); return; }
      if (m.t !== 'id') return;
      if (m.resumed) skipReplayUntil = Date.now() + 250;
      if (resuming && !m.resumed) { t.received = 0; term.write('\r\n\x1b[90mLa session précédente a expiré : nouvelle session.\x1b[0m\r\n'); }
      if (m.gap) term.write('\r\n\x1b[90m… (une partie de la sortie n’a pas été conservée)\x1b[0m\r\n');
      t.shellId = m.id; saveLayout();
    };
    ws.onopen = () => { setState(t, 'on'); send({ t: 'r', c: term.cols, r: term.rows }); };
    ws.onclose = e => {
      if (t.closed || t.ws !== ws) return;
      setState(t, 'off'); pwBar.hidden = true;
      term.write(e?.code === 4001
        ? '\r\n\x1b[38;2;108;193;155m●\x1b[0m \x1b[90mCe terminal a été repris dans une autre fenêtre. Entrée pour le récupérer ici.\x1b[0m\r\n'
        : '\r\n\x1b[38;2;108;193;155m●\x1b[0m \x1b[90mDéconnecté. Appuyez sur Entrée pour reconnecter.\x1b[0m\r\n');
    };
  };
  term.onData(d => {
    if (d.includes('\r') || d.includes('\x03')) { pwBar.hidden = true; pwDismissed = false; pwPromptActive = false; pwTyped = false; tail = ''; }
    else if (!pwBar.hidden) { pwTyped = true; }
    if (t.ws?.readyState === 1) send({ t: 'd', d });
    else if (d === '\r' && t.ws?.readyState === 3) connect();
  });
  term.onResize(({ cols, rows }) => send({ t: 'r', c: cols, r: rows }));
  term.attachCustomKeyEventHandler(e => {
    if (e.type !== 'keydown') return true;
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !pwBar.hidden && !pwTyped) {
      e.preventDefault(); pastePw(); return false;
    }
    const k = e.key.toLowerCase();
    if (k === 'k' && (e.metaKey || (e.ctrlKey && e.shiftKey))) { e.preventDefault(); openPalette(); return false; }
    if (k === 'f' && e.metaKey && !e.ctrlKey) { e.preventDefault(); t.bar.open(); return false; }   // Cmd+F sur Mac (Ctrl+F reste au shell)
    if (e.ctrlKey && e.altKey && k.startsWith('arrow')) return false;   // changement d'onglet, géré par la page
    if (!e.ctrlKey || !e.shiftKey) return true;
    if (k === 'c') { e.preventDefault(); copyText(term.getSelection()); return false; }
    if (k === 'v') return false;                       // collage natif du navigateur, géré par xterm
    if (k === 'f') { e.preventDefault(); t.bar.open(); return false; }
    return true;
  });

  const refreshTerm = () => {
    select(t);
    if (!t.ws || t.ws.readyState >= 2) return connect();
    fit.fit();
    term.refresh(0, Math.max(0, term.rows - 1));
    send({ t: 'r', c: term.cols, r: term.rows });
    term.focus();
  };
  const reconnectBtn = iconBtn('refresh', 'Actualiser / Reconnecter le terminal', refreshTerm, 'sub-tool');
  // Commande enregistrée : tapée dans le terminal, sans Entrée (vous la relisez, la complétez, puis la lancez vous-même).
  t.typeText = text => {
    if (t.ws?.readyState !== 1) return toast('Terminal déconnecté : reconnectez-le d’abord', 'error');
    send({ t: 'd', d: text }); select(t); term.focus();
  };
  t.subActions = [
    reconnectBtn,
    iconBtn('key', 'Coller le mot de passe enregistré', async () => {
      select(t);
      if (!pwKind()) return toast('Aucun mot de passe enregistré sur ce serveur (ouvrez « Modifier »)', 'info');
      if (!pwPromptActive && !await ask({ title: 'Aucune invite détectée', ok: 'Afficher le bouton', danger: true,
        detail: 'Le terminal ne semble pas demander de mot de passe actuellement. Si vous collez maintenant, le mot de passe risque d’apparaître en clair dans le terminal.' })) return;
      pwDismissed = false; showPwBar();
    }, 'sub-tool'),
    iconBtn('search', 'Rechercher dans le terminal (Ctrl+Maj+F)', () => t.openSearch(), 'sub-tool'),
    iconBtn('command', 'Commandes enregistrées', () => { select(t); openPalette('commande '); }, 'sub-tool'),
    iconBtn('settings', 'Fond et transparence SSH', ev => { ev.stopPropagation(); openTermBgMenu(ev.currentTarget); }, 'sub-tool'),
  ];
  t.onShow = () => { fit.fit(); term.focus(); };
  t.onResize = () => fit.fit();
  t.dispose = () => { t.closed = true; t.ws?.close(4000, 'Onglet fermé'); term.dispose(); };   // 4000 : le serveur ferme le shell aussitôt
  addTab(t, 'Terminal', 'terminal');
  connect();
}

