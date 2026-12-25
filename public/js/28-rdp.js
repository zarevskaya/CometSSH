/* ---------- Bureau distant RDP 100 % natif CometSSH (IronRDP WebAssembly) ----------
   Zéro iframe, zéro logo Devolutions : le composant officiel @devolutions/iron-remote-desktop
   et son moteur WASM (@devolutions/iron-remote-desktop-rdp) sont chargés à la demande uniquement
   à l'ouverture d'un onglet RDP, et relayés par cometssh-rdp (/jet/rdp) en arrière-plan. */
let rdpAvailable = false;
let ironLoadPromise = null;

function loadIronRdp() {
  if (!ironLoadPromise) {
    ironLoadPromise = Promise.all([
      import('/iron-rdp/desktop.js'),
      import('/iron-rdp/rdp.js'),
    ]).then(async ([deskMod, rdpMod]) => {
      if (typeof rdpMod.init === 'function') await rdpMod.init('WARN');
      return { deskMod, rdpMod };
    }).catch(err => {
      ironLoadPromise = null;
      throw err;
    });
  }
  return ironLoadPromise;
}

function openRdp(host) {
  if (!host) return;
  const existing = tabs.find(t => t.kind === 'rdp' && t.hostId === host.id);
  if (existing) return select(existing);

  const addr = `${host.address}:${host.port || 3389}`;
  const mount = el('div', { className: 'rdp-mount' });
  const statusText = el('strong', { textContent: `Connexion à ${host.name}…` });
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

  const dot = el('span', { className: 'rdp-dot' });
  const cadBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Envoyer Ctrl+Alt+Suppr', onclick: () => { ui?.ctrlAltDel?.(); } }, icon('shield'), el('span', { textContent: 'Ctrl+Alt+Suppr' }));
  const fullBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Plein écran', onclick: () => {
    if (document.fullscreenElement === stage) document.exitFullscreen?.();
    else stage.requestFullscreen?.().catch(() => {});
  } }, icon('monitor'), el('span', { textContent: 'Plein écran' }));
  const retryBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Reconnecter', onclick: () => connect() }, icon('refresh'));
  const toolbar = el('div', { className: 'rdp-bar', role: 'toolbar', 'aria-label': 'Contrôles RDP' },
    el('span', { className: 'rdp-badge' }, dot, el('strong', { textContent: host.name }), el('small', { textContent: 'RDP' })),
    el('span', { className: 'rdp-sep' }),
    cadBtn, fullBtn, retryBtn);

  const stage = el('div', { className: 'rdp-stage' }, mount, toolbar, overlay);
  const box = el('div', { className: 'term rdpbox', hidden: true }, stage);

  let ui = null, dead = false, ready = false, wc = null, resizeTimer = null;

  function setStatus(state, title, sub = '') {
    t.state = state;
    t.tab.dataset.state = state;
    dot.dataset.state = state;
    overlay.classList.toggle('hide', state === 'on');
    overlay.classList.toggle('err', state === 'off');
    overlay.querySelector('.rdp-spin').hidden = state !== 'wait';
    overlay.querySelector('.rdp-retry').hidden = state !== 'off';
    statusText.textContent = title;
    statusSub.textContent = sub;
    refreshDots();
  }

  function teardown() {
    ready = false;
    try { ui?.shutdown?.(); } catch {}
    ui = null; wc = null;
    mount.replaceChildren();
  }

  function resizeRemote() {
    if (!ready || !ui) return;
    const r = stage.getBoundingClientRect();
    if (r.width < 120 || r.height < 120) return;
    try { ui.resize(Math.round(r.width), Math.round(r.height)); } catch {}
  }

  async function connect() {
    if (dead) return;
    teardown();
    setStatus('wait', `Connexion à ${host.name}…`, addr);

    let mods, sess;
    try {
      [mods, sess] = await Promise.all([
        loadIronRdp(),
        api(`/api/hosts/${encodeURIComponent(host.id)}/rdp-session`, 'POST', {}),
      ]);
    } catch (err) {
      return setStatus('off', 'Impossible de démarrer la session RDP', err.message);
    }
    if (dead) return;

    const r = stage.getBoundingClientRect();
    const width = Math.max(640, Math.round(r.width || 1280));
    const height = Math.max(480, Math.round(r.height || 800));
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const wsUrl = `${proto}://${location.host}${sess.wsPath || '/jet/rdp'}`;

    const elem = document.createElement('iron-remote-desktop');
    elem.scale = 'fit';
    elem.flexcenter = 'true';
    elem.verbose = 'false';
    elem.module = mods.rdpMod.Backend;
    wc = elem;

    elem.addEventListener('ready', async ev => {
      if (dead || wc !== elem) return;
      ui = ev.detail?.irgUserInteraction;
      if (!ui) return setStatus('off', 'Composant IronRDP invalide', 'Interface irgUserInteraction introuvable.');
      try {
        ui.setEnableClipboard?.(true);
        ui.setEnableAutoClipboard?.(true);
        ui.setScale?.(1); // ScreenScale.Fit
        ui.setVisibility?.(true);
        ui.onWarningCallback?.(msg => console.warn('[IronRDP]', msg));
        const cfg = ui.configBuilder()
          .withDestination(sess.destination)
          .withProxyAddress(wsUrl)
          .withAuthToken(sess.token)
          .withUsername(sess.username || '')
          .withPassword(sess.password || '')
          .withServerDomain(sess.domain || '')
          .withDesktopSize({ width, height })
          .withExtension(mods.rdpMod.credentialsCallback(() => ({
            username: sess.username || '',
            password: sess.password || '',
            domain: sess.domain || '',
          })))
          .build();
        await ui.connect(cfg);
        if (dead || wc !== elem) return;
        ready = true;
        ui.setScale?.(1);
        ui.setVisibility?.(true);
        setStatus('on', host.name, '');
      } catch (err) {
        if (dead || wc !== elem) return;
        ready = false;
        const msg = typeof err === 'string' ? err : err?.backtrace?.() || err?.message || 'Erreur de connexion RDP';
        setStatus('off', 'Connexion RDP échouée', String(msg));
      }
    });

    elem.addEventListener('termination', ev => {
      if (dead || wc !== elem) return;
      ready = false;
      const reason = ev.detail?.reason?.() || 'Session fermée par le serveur distant.';
      setStatus('off', 'Session RDP terminée', String(reason));
    });

    mount.append(elem);
  }

  const t = {
    kind: 'rdp',
    hostId: host.id,
    box,
    state: 'wait',
    onShow() { wc?.focus?.(); },
    onResize() { clearTimeout(resizeTimer); resizeTimer = setTimeout(resizeRemote, 250); },
    dispose() {
      dead = true;
      clearTimeout(resizeTimer);
      teardown();
    },
  };
  addTab(t, 'Bureau', 'monitor');
  connect();
}
