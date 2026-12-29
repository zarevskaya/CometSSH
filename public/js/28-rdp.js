/* ---------- Bureau distant RDP 100 % natif CometSSH (IronRDP WASM direct sur <canvas>) ----------
   Aucun iframe, aucun wrapper Svelte, aucun logo Devolutions, aucun écran « Sign In » :
   pilote directement Backend.SessionBuilder de @devolutions/iron-remote-desktop-rdp. */
let rdpAvailable = false;
let ironRdpModPromise = null;

function loadIronRdpDirect() {
  if (!ironRdpModPromise) {
    ironRdpModPromise = import('/iron-rdp/rdp.js').then(async mod => {
      if (typeof mod.init === 'function') await mod.init('WARN');
      return mod;
    }).catch(err => {
      ironRdpModPromise = null;
      throw err;
    });
  }
  return ironRdpModPromise;
}

// Scancodes XT (PS/2 Set 1, préfixe E0 encodé 0xE0xx) pour les touches de contrôle / navigation.
const RDP_SCANCODES = {
  Escape: 0x01, Backspace: 0x0E, Tab: 0x0F, Enter: 0x1C, ControlLeft: 0x1D, ControlRight: 0xE01D,
  ShiftLeft: 0x2A, ShiftRight: 0x36, AltLeft: 0x38, AltRight: 0xE038, Space: 0x39, CapsLock: 0x3A,
  F1: 0x3B, F2: 0x3C, F3: 0x3D, F4: 0x3E, F5: 0x3F, F6: 0x40, F7: 0x41, F8: 0x42, F9: 0x43, F10: 0x44,
  F11: 0x57, F12: 0x58, NumLock: 0x45, ScrollLock: 0x46,
  Home: 0xE047, ArrowUp: 0xE048, PageUp: 0xE049, ArrowLeft: 0xE04B, ArrowRight: 0xE04D,
  End: 0xE04F, ArrowDown: 0xE050, PageDown: 0xE051, Insert: 0xE052, Delete: 0xE053,
  MetaLeft: 0xE05B, MetaRight: 0xE05C, ContextMenu: 0xE05D, NumpadEnter: 0xE01C,
};
// Cartographie directe pour les raccourcis clavier avec Ctrl/Alt/Meta.
const RDP_ALPHA_SC = {
  KeyQ: 0x10, KeyW: 0x11, KeyE: 0x12, KeyR: 0x13, KeyT: 0x14, KeyY: 0x15, KeyU: 0x16, KeyI: 0x17, KeyO: 0x18, KeyP: 0x19,
  KeyA: 0x1E, KeyS: 0x1F, KeyD: 0x20, KeyF: 0x21, KeyG: 0x22, KeyH: 0x23, KeyJ: 0x24, KeyK: 0x25, KeyL: 0x26,
  KeyZ: 0x2C, KeyX: 0x2D, KeyC: 0x2E, KeyV: 0x2F, KeyB: 0x30, KeyN: 0x31, KeyM: 0x32,
  Digit1: 0x02, Digit2: 0x03, Digit3: 0x04, Digit4: 0x05, Digit5: 0x06, Digit6: 0x07, Digit7: 0x08, Digit8: 0x09, Digit9: 0x0A, Digit0: 0x0B,
};

function openRdp(host) {
  if (!host) return;
  const existing = tabs.find(t => t.kind === 'rdp' && t.hostId === host.id);
  if (existing) return select(existing);

  const addr = `${host.address}:${host.port || 3389}`;
  const canvas = el('canvas', { className: 'rdp-canvas', tabIndex: 0 });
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
  const cadBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Envoyer Ctrl+Alt+Suppr', onclick: () => sendCad() }, icon('shield'), el('span', { textContent: 'Ctrl+Alt+Suppr' }));
  const fullBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Plein écran', onclick: () => {
    if (document.fullscreenElement === stage) document.exitFullscreen?.();
    else stage.requestFullscreen?.().catch(() => {});
  } }, icon('monitor'), el('span', { textContent: 'Plein écran' }));
  const retryBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Reconnecter', onclick: () => connect() }, icon('refresh'));
  const toolbar = el('div', { className: 'rdp-bar', role: 'toolbar', 'aria-label': 'Contrôles RDP' },
    el('span', { className: 'rdp-badge' }, dot, el('strong', { textContent: host.name }), el('small', { textContent: 'RDP' })),
    el('span', { className: 'rdp-sep' }),
    cadBtn, fullBtn, retryBtn);

  const stage = el('div', { className: 'rdp-stage' }, canvas, toolbar, overlay);
  const box = el('div', { className: 'term rdpbox', hidden: true }, stage);

  let rdp = null, session = null, dead = false, ready = false, resizeTimer = null;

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

  function applyTx(...events) {
    if (!ready || !session || !rdp) return;
    const tx = new rdp.Backend.InputTransaction();
    for (const ev of events) tx.addEvent(ev);
    try { session.applyInputs(tx); } catch {}
  }

  function sendCad() {
    if (!ready || !rdp) return;
    const D = rdp.Backend.DeviceEvent;
    applyTx(
      D.keyPressed(0x1D), D.keyPressed(0x38), D.keyPressed(0xE053),
      D.keyReleased(0xE053), D.keyReleased(0x38), D.keyReleased(0x1D)
    );
    canvas.focus();
  }

  function pointerCoords(e) {
    const r = canvas.getBoundingClientRect();
    const cw = canvas.width || 1, ch = canvas.height || 1;
    if (!r.width || !r.height) return [0, 0];
    // Calcul exact de la zone affichée (object-fit: contain) pour des clics au pixel près.
    const scale = Math.min(r.width / cw, r.height / ch);
    const ox = (r.width - cw * scale) / 2, oy = (r.height - ch * scale) / 2;
    return [
      Math.max(0, Math.min(cw, Math.round((e.clientX - r.left - ox) / scale))),
      Math.max(0, Math.min(ch, Math.round((e.clientY - r.top - oy) / scale))),
    ];
  }
  const mapBtn = b => b === 0 ? 0 : b === 1 ? 1 : b === 2 ? 2 : b;

  let moveRaf = 0, lastPos = null;
  canvas.addEventListener('pointermove', e => {
    if (!ready || !rdp) return;
    lastPos = pointerCoords(e);
    if (!moveRaf) {
      moveRaf = requestAnimationFrame(() => {
        moveRaf = 0;
        if (lastPos && ready && rdp) {
          applyTx(rdp.Backend.DeviceEvent.mouseMove(lastPos[0], lastPos[1]));
          lastPos = null;
        }
      });
    }
  });
  canvas.addEventListener('pointerdown', e => {
    if (!ready || !rdp) return;
    canvas.focus();
    const [x, y] = pointerCoords(e);
    applyTx(rdp.Backend.DeviceEvent.mouseMove(x, y), rdp.Backend.DeviceEvent.mouseButtonPressed(mapBtn(e.button)));
  });
  canvas.addEventListener('pointerup', e => {
    if (!ready || !rdp) return;
    const [x, y] = pointerCoords(e);
    applyTx(rdp.Backend.DeviceEvent.mouseMove(x, y), rdp.Backend.DeviceEvent.mouseButtonReleased(mapBtn(e.button)));
  });
  canvas.addEventListener('wheel', e => {
    if (!ready || !rdp) return;
    e.preventDefault();
    const vertical = Math.abs(e.deltaY) >= Math.abs(e.deltaX);
    const amount = vertical ? -Math.sign(e.deltaY) : Math.sign(e.deltaX);
    if (amount) applyTx(rdp.Backend.DeviceEvent.wheelRotations(vertical, amount, 1));
  }, { passive: false });
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  function sendKey(e, down) {
    if (!ready || !rdp) return;
    const D = rdp.Backend.DeviceEvent;
    const sc = RDP_SCANCODES[e.code] || ((e.ctrlKey || e.altKey || e.metaKey) && RDP_ALPHA_SC[e.code]);
    if (sc) {
      if (e.code === 'Tab' || e.code === 'Backspace' || e.code.startsWith('Arrow') || e.code.startsWith('F')) e.preventDefault();
      applyTx(down ? D.keyPressed(sc) : D.keyReleased(sc));
      return;
    }
    if (e.key && e.key.length === 1) {
      e.preventDefault();
      applyTx(down ? D.unicodePressed(e.key) : D.unicodeReleased(e.key));
    }
  }
  canvas.addEventListener('keydown', e => sendKey(e, true));
  canvas.addEventListener('keyup', e => sendKey(e, false));

  function teardown() {
    ready = false;
    try { session?.shutdown(); } catch {}
    session = null;
    canvas.width = 1;
    canvas.height = 1;
  }

  const alignW = v => Math.max(640, Math.round(v) & ~3);
  const alignH = v => Math.max(480, Math.round(v) & ~1);

  function resizeRemote() {
    if (!ready || !session) return;
    const r = stage.getBoundingClientRect();
    if (r.width < 120 || r.height < 120) return;
    const isFs = document.fullscreenElement === stage;
    const w = alignW(isFs ? Math.max(r.width, screen.width) : r.width);
    const h = alignH(isFs ? Math.max(r.height, screen.height) : r.height);
    try { session.resize(w, h); } catch {}
  }
  const onFsChange = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resizeRemote, 120);
  };
  document.addEventListener('fullscreenchange', onFsChange);

  async function connect() {
    if (dead) return;
    teardown();
    setStatus('wait', `Connexion à ${host.name}…`, addr);

    let mod, sess;
    try {
      [mod, sess] = await Promise.all([
        loadIronRdpDirect(),
        api(`/api/hosts/${encodeURIComponent(host.id)}/rdp-session`, 'POST', {}),
      ]);
    } catch (err) {
      return setStatus('off', 'Impossible de démarrer la session RDP', err.message);
    }
    if (dead) return;
    rdp = mod;

    const r = stage.getBoundingClientRect();
    const width = alignW(r.width || 1280);
    const height = alignH(r.height || 800);
    canvas.width = width;
    canvas.height = height;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const wsUrl = `${proto}://${location.host}${sess.wsPath || '/jet/rdp'}`;

    try {
      const builder = new rdp.Backend.SessionBuilder()
        .destination(sess.destination)
        .proxyAddress(wsUrl)
        .authToken(sess.token)
        .desktopSize(new rdp.Backend.DesktopSize(width, height))
        .renderCanvas(canvas)
        .setCursorStyleCallback((kind, data, hx, hy) => {
          if (kind === 'none') canvas.style.cursor = 'none';
          else if (kind === 'url' && typeof data === 'string' && /^data:image\//.test(data) && !data.includes('"')) {
            canvas.style.cursor = `url("${data}") ${hx || 0} ${hy || 0}, auto`;
          } else canvas.style.cursor = 'default';
        })
        .setCursorStyleCallbackContext(null)
        .canvasResizedCallback(() => {})
        .extension(rdp.credentialsCallback(() => ({
          username: sess.username || '',
          password: sess.password || '',
          ...(sess.domain ? { domain: sess.domain } : {}),
        })))
        .extension(rdp.displayControl(true))
        .extension(rdp.keyboardLayout(0x040c));

      session = await builder.connect();
      if (dead) { teardown(); return; }
      ready = true;
      setStatus('on', host.name, '');
      canvas.focus();
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resizeRemote, 300);

      session.run().then(info => {
        if (dead) return;
        ready = false;
        setStatus('off', 'Session RDP terminée', info?.reason?.() || 'Session fermée.');
      }).catch(err => {
        if (dead) return;
        ready = false;
        const msg = typeof err === 'string' ? err : err?.backtrace?.() || err?.message || 'Erreur RDP';
        setStatus('off', 'Session RDP interrompue', String(msg));
      });
    } catch (err) {
      if (dead) return;
      ready = false;
      const msg = typeof err === 'string' ? err : err?.backtrace?.() || err?.message || 'Erreur de connexion RDP';
      setStatus('off', 'Connexion RDP échouée', String(msg));
    }
  }

  const t = {
    kind: 'rdp',
    hostId: host.id,
    box,
    state: 'wait',
    onShow() { canvas.focus(); },
    onResize() { clearTimeout(resizeTimer); resizeTimer = setTimeout(resizeRemote, 250); },
    dispose() {
      dead = true;
      document.removeEventListener('fullscreenchange', onFsChange);
      clearTimeout(resizeTimer);
      cancelAnimationFrame(moveRaf);
      teardown();
    },
  };
  addTab(t, 'Bureau', 'monitor');
  connect();
}
