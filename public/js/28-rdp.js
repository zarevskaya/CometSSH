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

function copyTextFallback(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(() => true, () => legacyCopy(text));
  }
  return Promise.resolve(legacyCopy(text));
}
function legacyCopy(text) {
  const ta = el('textarea', { value: text, style: 'position:fixed;left:-9999px;top:0;opacity:0' });
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}

function openRdp(host) {
  if (!host) return;
  const existing = tabs.find(t => t.kind === 'rdp' && t.hostId === host.id);
  if (existing) return select(existing);

  const addr = `${host.address}:${host.port || 3389}`;
  const canvas = el('canvas', { className: 'rdp-canvas', tabIndex: 0 });
  const kbdInput = el('input', {
    type: 'text',
    className: 'rdp-kbd-proxy',
    autocomplete: 'off',
    autocorrect: 'off',
    autocapitalize: 'off',
    spellcheck: false,
    'aria-label': 'Clavier virtuel RDP',
  });
  const ripple = el('span', { className: 'rdp-ripple', hidden: true, ariaHidden: 'true' });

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

  // Panneau Presse-papiers (fallback universel HTTP / Safari / mobile + aperçu du contenu distant).
  const clipArea = el('textarea', {
    className: 'rdp-clip-ta',
    rows: 4,
    placeholder: 'Collez du texte ici pour l’envoyer vers Windows, ou récupérez ce que vous copiez sur le bureau distant…',
  });
  const clipHint = el('small', { className: 'rdp-clip-hint', textContent: 'Synchronisation auto active en HTTPS ; utilisez ce panneau si besoin.' });
  const clipSendBtn = button('upload', 'Envoyer vers Windows', async () => {
    const txt = clipArea.value;
    if (!txt) return;
    const ok = await pushClipboardToRemote(txt, true);
    if (ok) toast('Texte envoyé au presse-papiers Windows', 'ok');
  }, 'sm primary');
  const clipCopyBtn = button('copy', 'Copier ici', async () => {
    if (!clipArea.value) return;
    const ok = await copyTextFallback(clipArea.value);
    toast(ok ? 'Copié dans votre presse-papiers' : 'Impossible de copier automatiquement', ok ? 'ok' : 'error');
  }, 'sm ghost');
  const clipCloseBtn = el('button', { type: 'button', className: 'ib', title: 'Fermer', onclick: () => toggleClip(false) }, icon('x'));
  const clipPanel = el('div', { className: 'rdp-clip', hidden: true },
    el('div', { className: 'rdp-clip-head' }, el('strong', { textContent: 'Presse-papiers RDP' }), clipCloseBtn),
    clipArea,
    clipHint,
    el('div', { className: 'rdp-clip-acts' }, clipCopyBtn, clipSendBtn));
  for (const evName of ['keydown', 'keyup', 'pointerdown', 'pointerup', 'wheel']) {
    clipPanel.addEventListener(evName, e => e.stopPropagation());
  }

  const dot = el('span', { className: 'rdp-dot' });
  const clipBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Presse-papiers bidirectionnel', onclick: () => toggleClip() }, icon('copy'), el('span', { textContent: 'Presse-papiers' }));
  const kbdBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Clavier virtuel (mobile)', onclick: () => toggleKeyboard() }, icon('edit'), el('span', { textContent: 'Clavier' }));
  const zoomResetBtn = el('button', { type: 'button', className: 'rdp-tb-btn rdp-zoom-btn', title: 'Réinitialiser le zoom', hidden: true, onclick: () => resetView() }, icon('search'), el('span', { textContent: '100 %' }));
  const cadBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Envoyer Ctrl+Alt+Suppr', onclick: () => sendCad() }, icon('shield'), el('span', { textContent: 'Ctrl+Alt+Suppr' }));
  const fullBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Plein écran', onclick: () => {
    if (document.fullscreenElement === stage) document.exitFullscreen?.();
    else stage.requestFullscreen?.().catch(() => {});
  } }, icon('monitor'), el('span', { textContent: 'Plein écran' }));
  const retryBtn = el('button', { type: 'button', className: 'rdp-tb-btn', title: 'Reconnecter', onclick: () => connect() }, icon('refresh'));
  const toolbar = el('div', { className: 'rdp-bar', role: 'toolbar', 'aria-label': 'Contrôles RDP' },
    el('span', { className: 'rdp-badge' }, dot, el('strong', { textContent: host.name }), el('small', { textContent: 'RDP' })),
    el('span', { className: 'rdp-sep' }),
    clipBtn, kbdBtn, zoomResetBtn, cadBtn, fullBtn, retryBtn);

  const stage = el('div', { className: 'rdp-stage' }, canvas, kbdInput, ripple, toolbar, clipPanel, overlay);
  const box = el('div', { className: 'term rdpbox', hidden: true }, stage);

  let rdp = null, session = null, dead = false, ready = false, resizeTimer = null;
  let remoteClipText = '', lastSentClipText = '', clipPulseTimer = null;
  let view = { scale: 1, tx: 0, ty: 0 };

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

  /* ---------- Presse-papiers bidirectionnel ---------- */
  function toggleClip(force) {
    const visible = typeof force === 'boolean' ? force : clipPanel.hidden;
    clipPanel.hidden = !visible;
    clipBtn.classList.toggle('active', visible);
    if (visible) {
      if (remoteClipText && !clipArea.value) clipArea.value = remoteClipText;
      clipArea.focus();
    } else if (ready) {
      canvas.focus();
    }
  }

  async function pushClipboardToRemote(text, force = false) {
    if (!ready || !session || !rdp || typeof text !== 'string' || !text.length) return false;
    if (!force && text === lastSentClipText) return false;
    try {
      const data = new rdp.Backend.ClipboardData();
      data.addText('text/plain', text);
      await session.onClipboardPaste(data);
      lastSentClipText = text;
      return true;
    } catch {
      return false;
    }
  }

  async function syncBrowserClipboard() {
    if (!ready || !session || !rdp || !navigator.clipboard?.readText) return;
    try {
      const text = await navigator.clipboard.readText();
      if (text && text !== lastSentClipText) await pushClipboardToRemote(text);
    } catch {}
  }

  function handleRemoteClipboard(data) {
    if (!data || typeof data.items !== 'function') return;
    let text = '';
    try {
      const items = data.items() || [];
      for (const item of items) {
        const mime = String(item?.mimeType?.() || '');
        if (mime.startsWith('text/plain') || (!text && mime.startsWith('text/'))) {
          const val = item?.value?.();
          if (typeof val === 'string') text = val;
        }
      }
    } catch { return; }
    if (!text) return;
    remoteClipText = text;
    lastSentClipText = text;
    clipArea.value = text;
    clipBtn.classList.add('has-clip');
    clearTimeout(clipPulseTimer);
    clipPulseTimer = setTimeout(() => clipBtn.classList.remove('has-clip'), 2200);
    if (navigator.clipboard?.writeText && document.hasFocus()) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
  }

  const onWindowFocus = () => {
    if (!dead && ready && !box.hidden) syncBrowserClipboard();
  };
  window.addEventListener('focus', onWindowFocus);

  /* ---------- Zoom & pan local (tactile) ---------- */
  function applyView() {
    const r = stage.getBoundingClientRect();
    const s = Math.max(1, Math.min(3.5, view.scale));
    view.scale = s;
    if (s <= 1.01) {
      view.scale = 1; view.tx = 0; view.ty = 0;
      canvas.style.transform = '';
      zoomResetBtn.hidden = true;
      return;
    }
    const maxX = (r.width * (s - 1)) / 2;
    const maxY = (r.height * (s - 1)) / 2;
    view.tx = Math.max(-maxX, Math.min(maxX, view.tx));
    view.ty = Math.max(-maxY, Math.min(maxY, view.ty));
    canvas.style.transform = `translate(${view.tx.toFixed(1)}px, ${view.ty.toFixed(1)}px) scale(${s.toFixed(3)})`;
    zoomResetBtn.hidden = false;
    zoomResetBtn.querySelector('span').textContent = `${Math.round(s * 100)} %`;
  }
  function resetView() { view = { scale: 1, tx: 0, ty: 0 }; applyView(); }

  /* ---------- Clavier virtuel mobile ---------- */
  function toggleKeyboard(force) {
    const visible = typeof force === 'boolean' ? force : document.activeElement !== kbdInput;
    if (visible) {
      kbdInput.value = '';
      kbdInput.focus({ preventScroll: true });
      kbdBtn.classList.add('active');
    } else {
      kbdInput.blur();
      kbdBtn.classList.remove('active');
      if (ready) canvas.focus();
    }
  }
  kbdInput.addEventListener('blur', () => kbdBtn.classList.remove('active'));
  kbdInput.addEventListener('input', () => {
    const val = kbdInput.value;
    kbdInput.value = '';
    if (!val || !ready || !rdp) return;
    const D = rdp.Backend.DeviceEvent;
    const events = [];
    for (const ch of Array.from(val)) {
      if (ch === '\n' || ch === '\r') {
        events.push(D.keyPressed(0x1C), D.keyReleased(0x1C));
      } else {
        events.push(D.unicodePressed(ch), D.unicodeReleased(ch));
      }
    }
    if (events.length) applyTx(...events);
  });
  kbdInput.addEventListener('keydown', e => {
    if (!ready || !rdp) return;
    const sc = RDP_SCANCODES[e.code] || (e.key === 'Backspace' ? 0x0E : e.key === 'Enter' ? 0x1C : e.key === 'Tab' ? 0x0F : e.key === 'Escape' ? 0x01 : 0);
    if (sc) {
      e.preventDefault();
      const D = rdp.Backend.DeviceEvent;
      applyTx(D.keyPressed(sc), D.keyReleased(sc));
    }
  });

  function showRipple(clientX, clientY, right = false) {
    const r = stage.getBoundingClientRect();
    ripple.style.left = `${clientX - r.left}px`;
    ripple.style.top = `${clientY - r.top}px`;
    ripple.classList.toggle('right', right);
    ripple.hidden = false;
    ripple.classList.remove('pop');
    void ripple.offsetWidth;
    ripple.classList.add('pop');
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
    // Calcul exact de la zone affichée (object-fit: contain), y compris sous transform scale/translate.
    const scale = Math.min(r.width / cw, r.height / ch);
    const ox = (r.width - cw * scale) / 2, oy = (r.height - ch * scale) / 2;
    return [
      Math.max(0, Math.min(cw, Math.round((e.clientX - r.left - ox) / scale))),
      Math.max(0, Math.min(ch, Math.round((e.clientY - r.top - oy) / scale))),
    ];
  }
  const mapBtn = b => b === 0 ? 0 : b === 1 ? 1 : b === 2 ? 2 : b;

  /* ---------- Entrées souris + tactile ---------- */
  let moveRaf = 0, lastPos = null;
  const touches = new Map();
  let touchState = null; // { id, sx, sy, lx, ly, moved, longTimer, longFired, dragging }
  let pinchState = null; // { dist, cx, cy, scrollAccY, scrollAccX }

  function clearTouchTimer() {
    if (touchState?.longTimer) { clearTimeout(touchState.longTimer); touchState.longTimer = null; }
  }

  canvas.addEventListener('pointerdown', e => {
    if (!ready || !rdp) return;
    if (!clipPanel.hidden) toggleClip(false);
    if (e.pointerType !== 'touch') {
      canvas.focus();
      const [x, y] = pointerCoords(e);
      applyTx(rdp.Backend.DeviceEvent.mouseMove(x, y), rdp.Backend.DeviceEvent.mouseButtonPressed(mapBtn(e.button)));
      return;
    }
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (touches.size === 1) {
      const [x, y] = pointerCoords(e);
      touchState = {
        id: e.pointerId,
        sx: e.clientX, sy: e.clientY,
        lx: e.clientX, ly: e.clientY,
        moved: false, longFired: false, dragging: false,
        longTimer: setTimeout(() => {
          if (!touchState || touchState.moved || touches.size !== 1 || !ready || !rdp) return;
          touchState.longFired = true;
          const D = rdp.Backend.DeviceEvent;
          applyTx(D.mouseMove(x, y), D.mouseButtonPressed(2), D.mouseButtonReleased(2));
          showRipple(touchState.sx, touchState.sy, true);
        }, 480),
      };
      pinchState = null;
    } else if (touches.size === 2) {
      clearTouchTimer();
      if (touchState?.dragging) {
        applyTx(rdp.Backend.DeviceEvent.mouseButtonReleased(0));
        touchState.dragging = false;
      }
      touchState = null;
      const [a, b] = Array.from(touches.values());
      pinchState = {
        dist: Math.hypot(b.x - a.x, b.y - a.y) || 1,
        cx: (a.x + b.x) / 2,
        cy: (a.y + b.y) / 2,
        scrollAccY: 0,
        scrollAccX: 0,
      };
    }
  });

  canvas.addEventListener('pointermove', e => {
    if (!ready || !rdp) return;
    if (e.pointerType !== 'touch') {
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
      return;
    }
    if (!touches.has(e.pointerId)) return;
    e.preventDefault();
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (touches.size === 2 && pinchState) {
      const [a, b] = Array.from(touches.values());
      const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const ratio = dist / pinchState.dist;
      const dx = cx - pinchState.cx;
      const dy = cy - pinchState.cy;
      const zooming = Math.abs(ratio - 1) > 0.025 || view.scale > 1.01;
      if (zooming) {
        view.scale *= ratio;
        view.tx += dx;
        view.ty += dy;
        applyView();
      } else {
        // 2 doigts parallèles (sans zoom) : molette Windows.
        pinchState.scrollAccY += dy;
        pinchState.scrollAccX += dx;
        const step = 22;
        if (Math.abs(pinchState.scrollAccY) >= step) {
          const ticks = Math.trunc(pinchState.scrollAccY / step);
          pinchState.scrollAccY -= ticks * step;
          applyTx(rdp.Backend.DeviceEvent.wheelRotations(true, ticks, 1));
        }
        if (Math.abs(pinchState.scrollAccX) >= step) {
          const ticks = Math.trunc(pinchState.scrollAccX / step);
          pinchState.scrollAccX -= ticks * step;
          applyTx(rdp.Backend.DeviceEvent.wheelRotations(false, -ticks, 1));
        }
      }
      pinchState.dist = dist;
      pinchState.cx = cx;
      pinchState.cy = cy;
      return;
    }

    if (touches.size === 1 && touchState && touchState.id === e.pointerId) {
      const dx = e.clientX - touchState.lx;
      const dy = e.clientY - touchState.ly;
      touchState.lx = e.clientX;
      touchState.ly = e.clientY;
      if (!touchState.moved && Math.hypot(e.clientX - touchState.sx, e.clientY - touchState.sy) > 9) {
        touchState.moved = true;
        clearTouchTimer();
        if (view.scale <= 1.01 && !touchState.longFired) {
          const [x, y] = pointerCoords(e);
          applyTx(rdp.Backend.DeviceEvent.mouseMove(x, y), rdp.Backend.DeviceEvent.mouseButtonPressed(0));
          touchState.dragging = true;
        }
      }
      if (touchState.moved) {
        if (view.scale > 1.01) {
          view.tx += dx;
          view.ty += dy;
          applyView();
        } else if (touchState.dragging) {
          const [x, y] = pointerCoords(e);
          applyTx(rdp.Backend.DeviceEvent.mouseMove(x, y));
        }
      }
    }
  });

  function endTouch(e) {
    if (!touches.has(e.pointerId)) return;
    touches.delete(e.pointerId);
    if (touchState && touchState.id === e.pointerId) {
      clearTouchTimer();
      if (ready && rdp) {
        const D = rdp.Backend.DeviceEvent;
        if (touchState.dragging) {
          const [x, y] = pointerCoords(e);
          applyTx(D.mouseMove(x, y), D.mouseButtonReleased(0));
        } else if (!touchState.moved && !touchState.longFired) {
          const [x, y] = pointerCoords(e);
          applyTx(D.mouseMove(x, y), D.mouseButtonPressed(0), D.mouseButtonReleased(0));
          showRipple(e.clientX, e.clientY, false);
        }
      }
      touchState = null;
    }
    if (touches.size < 2) pinchState = null;
  }

  canvas.addEventListener('pointerup', e => {
    if (!ready || !rdp) return;
    if (e.pointerType === 'touch') return endTouch(e);
    const [x, y] = pointerCoords(e);
    applyTx(rdp.Backend.DeviceEvent.mouseMove(x, y), rdp.Backend.DeviceEvent.mouseButtonReleased(mapBtn(e.button)));
  });
  canvas.addEventListener('pointercancel', e => {
    if (e.pointerType === 'touch') endTouch(e);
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
    if (down && (e.ctrlKey || e.metaKey) && e.code === 'KeyV') syncBrowserClipboard();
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
    clearTouchTimer();
    touches.clear();
    touchState = null;
    pinchState = null;
    resetView();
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
        .remoteClipboardChangedCallback(handleRemoteClipboard)
        .forceClipboardUpdateCallback(() => { syncBrowserClipboard(); })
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
      syncBrowserClipboard();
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
    onShow() { canvas.focus(); syncBrowserClipboard(); },
    onResize() { clearTimeout(resizeTimer); resizeTimer = setTimeout(resizeRemote, 250); },
    dispose() {
      dead = true;
      window.removeEventListener('focus', onWindowFocus);
      document.removeEventListener('fullscreenchange', onFsChange);
      clearTimeout(resizeTimer);
      clearTimeout(clipPulseTimer);
      cancelAnimationFrame(moveRaf);
      teardown();
    },
  };
  addTab(t, 'Bureau', 'monitor');
  connect();
}
