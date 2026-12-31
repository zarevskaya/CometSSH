/* ---------- Bureau distant VNC léger (noVNC RFB natif, 0 conteneur externe) ----------
   Le cœur RFB (@novnc/novnc/core/rfb.js) n'est chargé à la demande qu'à l'ouverture d'un onglet VNC. */
let novncModPromise = null;

function loadNoVnc() {
  if (!novncModPromise) {
    novncModPromise = import('/vnc/core/rfb.js').then(mod => mod.default || mod).catch(err => {
      novncModPromise = null;
      throw err;
    });
  }
  return novncModPromise;
}

function openVnc(host) {
  if (!host) return;
  const existing = tabs.find(t => t.kind === 'vnc' && t.hostId === host.id);
  if (existing) return select(existing);

  const addr = `${host.address}:${host.port || 5900}`;
  const screen = el('div', { className: 'vnc-screen' });
  const kbdInput = el('input', {
    type: 'text',
    className: 'rdp-kbd-proxy',
    autocomplete: 'off',
    autocorrect: 'off',
    autocapitalize: 'off',
    spellcheck: false,
    'aria-label': 'Clavier virtuel VNC',
  });

  const statusText = el('strong', { textContent: `Connexion VNC à ${host.name}…` });
  const statusSub = el('small', { textContent: addr });
  const overlay = el('div', { className: 'rdp-overlay' },
    el('div', { className: 'rdp-card' },
      el('span', { className: 'spin rdp-spin', ariaHidden: 'true' }),
      statusText,
      statusSub,
      el('div', { className: 'rdp-card-acts' },
        button('refresh', 'Réessayer', () => connect(), 'sm primary rdp-retry'),
        button('x', 'Fermer', () => closeTab(t), 'sm ghost'))));
  overlay.querySelector('.rdp-retry').hidden = true;

  // Panneau Presse-papiers VNC bidirectionnel (fonctionne aussi en HTTP local et mobile).
  const clipArea = el('textarea', {
    className: 'rdp-clip-ta',
    rows: 4,
    placeholder: 'Collez du texte ici pour l’envoyer vers le bureau VNC, ou récupérez ce qui est copié à distance…',
  });
  const clipHint = el('small', { className: 'rdp-clip-hint', textContent: 'Synchronisation auto active en HTTPS ; utilisez ce panneau si besoin.' });
  const clipSendBtn = button('upload', 'Envoyer vers VNC', () => {
    if (!clipArea.value || !rfb || !ready) return;
    try {
      rfb.clipboardPasteFrom(clipArea.value);
      toast('Texte envoyé au presse-papiers VNC', 'ok');
    } catch {}
  }, 'sm primary');
  const clipCopyBtn = button('copy', 'Copier ici', async () => {
    if (!clipArea.value) return;
    const ok = await copyTextFallback(clipArea.value);
    toast(ok ? 'Copié dans votre presse-papiers' : 'Impossible de copier automatiquement', ok ? 'ok' : 'error');
  }, 'sm ghost');
  const clipCloseBtn = el('button', { type: 'button', className: 'ib', title: 'Fermer', onclick: () => toggleVncClip(false) }, icon('x'));
  const clipPanel = el('div', { className: 'rdp-clip', hidden: true },
    el('div', { className: 'rdp-clip-head' }, el('strong', { textContent: 'Presse-papiers VNC' }), clipCloseBtn),
    clipArea,
    clipHint,
    el('div', { className: 'rdp-clip-acts' }, clipCopyBtn, clipSendBtn));
  for (const evName of ['keydown', 'keyup', 'pointerdown', 'pointerup', 'wheel']) {
    clipPanel.addEventListener(evName, e => e.stopPropagation());
  }

  const dot = el('span', { className: 'rdp-dot' });
  const clipBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Presse-papiers bidirectionnel', onclick: () => toggleVncClip() }, icon('copy'), el('span', { textContent: 'Presse-papiers' }));
  const kbdBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Clavier virtuel (mobile)', onclick: () => toggleVncKbd() }, icon('edit'), el('span', { textContent: 'Clavier' }));
  const cadBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Envoyer Ctrl+Alt+Suppr', onclick: () => { if (rfb && ready) { rfb.sendCtrlAltDel(); rfb.focus(); } } }, icon('shield'), el('span', { textContent: 'Ctrl+Alt+Suppr' }));
  const fullBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Plein écran', onclick: () => {
    if (document.fullscreenElement === stage) document.exitFullscreen?.();
    else stage.requestFullscreen?.().catch(() => {});
  } }, icon('monitor'), el('span', { textContent: 'Plein écran' }));
  const retryBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Reconnecter', onclick: () => connect() }, icon('refresh'));
  const toolbar = el('div', { className: 'rdp-bar', role: 'toolbar', 'aria-label': 'Contrôles VNC' },
    el('span', { className: 'rdp-badge' }, dot, el('strong', { textContent: host.name }), el('small', { textContent: 'VNC' })),
    el('span', { className: 'rdp-sep' }),
    clipBtn, kbdBtn, cadBtn, fullBtn, retryBtn);

  const stage = el('div', { className: 'rdp-stage' }, screen, kbdInput, toolbar, clipPanel, overlay);
  const box = el('div', { className: 'term rdpbox', hidden: true }, stage);

  let rfb = null, dead = false, ready = false, remoteClip = '', clipPulse = null;

  function setStatus(state, title, detail = '') {
    t.state = state;
    t.tab.dataset.state = state;
    dot.dataset.state = state;
    overlay.classList.toggle('hide', state === 'on');
    overlay.classList.toggle('err', state === 'off');
    overlay.querySelector('.rdp-spin').hidden = state !== 'wait';
    overlay.querySelector('.rdp-retry').hidden = state !== 'off';
    statusText.textContent = title;
    statusSub.textContent = detail;
    refreshDots();
  }

  function toggleVncClip(force) {
    const visible = typeof force === 'boolean' ? force : clipPanel.hidden;
    clipPanel.hidden = !visible;
    clipBtn.classList.toggle('active', visible);
    if (visible) {
      if (remoteClip && !clipArea.value) clipArea.value = remoteClip;
      clipArea.focus();
    } else if (rfb && ready) {
      rfb.focus();
    }
  }

  function toggleVncKbd(force) {
    const visible = typeof force === 'boolean' ? force : document.activeElement !== kbdInput;
    if (visible) {
      kbdInput.value = '';
      kbdInput.focus({ preventScroll: true });
      kbdBtn.classList.add('active');
    } else {
      kbdInput.blur();
      kbdBtn.classList.remove('active');
      if (rfb && ready) rfb.focus();
    }
  }
  kbdInput.addEventListener('blur', () => kbdBtn.classList.remove('active'));
  kbdInput.addEventListener('input', () => {
    const val = kbdInput.value;
    kbdInput.value = '';
    if (!val || !rfb || !ready) return;
    for (const ch of Array.from(val)) {
      if (ch === '\n' || ch === '\r') rfb.sendKey(0xff0d, 'Enter');
      else {
        const cp = ch.codePointAt(0);
        rfb.sendKey(cp > 0xff ? (0x01000000 | cp) : cp);
      }
    }
  });
  kbdInput.addEventListener('keydown', e => {
    if (!rfb || !ready) return;
    const map = { Backspace: 0xff08, Enter: 0xff0d, Tab: 0xff09, Escape: 0xff1b, ArrowLeft: 0xff51, ArrowUp: 0xff52, ArrowRight: 0xff53, ArrowDown: 0xff54 };
    const ks = map[e.key];
    if (ks) { e.preventDefault(); rfb.sendKey(ks, e.code); }
  });

  function teardown() {
    ready = false;
    try { rfb?.disconnect(); } catch {}
    rfb = null;
    screen.replaceChildren();
  }

  async function connect() {
    if (dead) return;
    teardown();
    setStatus('wait', `Connexion VNC à ${host.name}…`, addr);

    let RFB, sess;
    try {
      [RFB, sess] = await Promise.all([
        loadNoVnc(),
        api(`/api/hosts/${encodeURIComponent(host.id)}/vnc-session`, 'POST', {}),
      ]);
    } catch (err) {
      return setStatus('off', 'Impossible de démarrer la session VNC', err.message);
    }
    if (dead) return;

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const wsUrl = `${proto}://${location.host}${sess.wsPath || '/jet/vnc'}?token=${encodeURIComponent(sess.token)}`;
    try {
      const creds = {};
      if (sess.password) creds.password = sess.password;
      if (sess.username) creds.username = sess.username;
      rfb = new RFB(screen, wsUrl, { credentials: creds });
      rfb.scaleViewport = true;
      rfb.resizeSession = true;
      rfb.clipViewport = false;
      rfb.background = '#0a0c12';

      rfb.addEventListener('connect', () => {
        if (dead) return;
        ready = true;
        setStatus('on', host.name, '');
        rfb.focus();
      });
      rfb.addEventListener('disconnect', e => {
        if (dead) return;
        ready = false;
        const clean = e?.detail?.clean;
        setStatus('off', clean ? 'Session VNC terminée' : 'Session VNC interrompue', clean ? 'Session fermée.' : 'Connexion perdue avec le serveur VNC.');
      });
      rfb.addEventListener('credentialsrequired', () => {
        if (dead) return;
        setStatus('off', 'Mot de passe VNC requis', 'Renseignez le mot de passe VNC dans « Modifier » puis réessayez.');
        try { rfb?.disconnect(); } catch {}
      });
      rfb.addEventListener('securityfailure', e => {
        if (dead) return;
        ready = false;
        setStatus('off', 'Authentification VNC refusée', e?.detail?.reason || 'Identifiants VNC incorrects.');
      });
      rfb.addEventListener('clipboard', e => {
        const text = e?.detail?.text;
        if (!text) return;
        remoteClip = text;
        clipArea.value = text;
        clipBtn.classList.add('has-clip');
        clearTimeout(clipPulse);
        clipPulse = setTimeout(() => clipBtn.classList.remove('has-clip'), 2200);
        if (navigator.clipboard?.writeText && document.hasFocus()) {
          navigator.clipboard.writeText(text).catch(() => {});
        }
      });
    } catch (err) {
      if (dead) return;
      ready = false;
      setStatus('off', 'Connexion VNC échouée', err?.message || 'Erreur VNC');
    }
  }

  const t = {
    kind: 'vnc',
    hostId: host.id,
    box,
    state: 'wait',
    onShow() { if (rfb && ready) rfb.focus(); },
    onResize() {},
    dispose() {
      dead = true;
      clearTimeout(clipPulse);
      teardown();
    },
  };
  addTab(t, 'VNC', 'tv');
  connect();
}
