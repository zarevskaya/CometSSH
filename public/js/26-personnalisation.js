/* ---------- Paramètres › Apparence : teinte des panneaux, couleur des icônes, fonds prédéfinis, barres de progression ----------
   Catalogue commun à CometSSH, Dockage et Cloud (voir 03-theme.js). Chaque choix s'applique tout de suite puis s'enregistre. */
function radioRow(box, pick) {
  box.onkeydown = e => {
    const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!dir) return;
    e.preventDefault();
    const items = [...box.children], i = items.findIndex(x => x.getAttribute('aria-checked') === 'true');
    const next = items[(i + dir + items.length) % items.length];
    next.click(); next.focus();
  };
  return box;
}
function optionGroup(title, text, ...kids) {
  return el('div', { className: 'set-group' }, el('div', { className: 'set-row-head' }, el('h3', { textContent: title }), el('p', { textContent: text })), ...kids);
}
// Rangée de pastilles de couleur (teinte des panneaux, couleur des icônes)
function chipRow(label, list, selected, onPick) {
  const box = el('div', { className: 'chip-grid', role: 'radiogroup', ariaLabel: label });
  const paint = id => { for (const b of box.children) { const on = b.dataset.id === id; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; } };
  for (const [id, name, color] of list) {
    const dot = el('span', { className: 'chip-dot', ariaHidden: 'true' }); dot.style.background = color;
    const b = el('button', { type: 'button', className: 'chip', role: 'radio', onclick: () => { paint(id); onPick(id); } }, dot, el('span', { textContent: name }));
    b.dataset.id = id; box.append(b);
  }
  paint(selected);
  return radioRow(box);
}
function surfaceGroup(saved) {
  const row = chipRow('Teinte des panneaux', UI_SURFACES, surfaceNow(), id => saved(api('/api/settings', 'PUT', { surface: applySurface(id) }).then(() => true, err => { toast(err.message, 'error'); return false; })));
  return optionGroup('Teinte des panneaux', 'La couleur de fond de la barre des serveurs, des panneaux et des fenêtres, en mode sombre comme en mode clair.', row);
}
function itemColorGroup(saved) {
  const row = chipRow('Couleur des icônes', UI_ITEM_COLORS, itemColorNow(), id => saved(api('/api/settings', 'PUT', { itemColor: applyItemColor(id) }).then(() => true, err => { toast(err.message, 'error'); return false; })));
  return optionGroup('Couleur des icônes', 'Couleur par défaut des icônes des serveurs. Un serveur auquel vous avez choisi une couleur la garde.', row);
}
// Fonds prédéfinis : « Uni » ou un dégradé, pour l'application ou pour la page de connexion (qui peut aussi suivre l'application).
function presetGroup(saved, { login = false, onUpdate = null } = {}) {
  const options = login ? [['meme', 'Comme l’application', UI_BG_PRESETS[2][2], ''], ...UI_BG_PRESETS] : UI_BG_PRESETS;
  const now = () => (login ? loginBgPresetId : bgPresetId);
  const box = el('div', { className: 'bgp-grid', role: 'radiogroup', ariaLabel: login ? 'Fond prédéfini de connexion' : 'Fond prédéfini' });
  const paint = id => { for (const b of box.children) { const on = b.dataset.id === id; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; } };
  for (const [id, name, gradient, size] of options) {
    const thumb = el('span', { className: 'bgp-thumb', ariaHidden: 'true' });
    thumb.style.backgroundImage = gradient; thumb.style.backgroundSize = size;
    const b = el('button', { type: 'button', className: 'bgp-opt', role: 'radio', onclick: () => {
      paint(id);
      const applied = login ? applyLoginBgPreset(id) : applyBgPreset(id);
      onUpdate?.();
      saved(api('/api/settings', 'PUT', { [login ? 'loginBgPreset' : 'bgPreset']: applied }).then(() => true, err => { toast(err.message, 'error'); return false; }));
    } }, thumb, el('span', { textContent: name }));
    b.dataset.id = id; box.append(b);
  }
  paint(now());
  return optionGroup(login ? 'Fond prédéfini de la page de connexion' : 'Fond prédéfini',
    login ? 'Un fond sans image pour la page de connexion. Une image envoyée ci-dessous le remplace.' : 'Un dégradé ou une trame derrière l’application. Une image envoyée comme fond d’écran le remplace.', radioRow(box));
}
// Effet des barres de progression : jauges du tableau de bord, transferts de fichiers. Aperçu de chaque choix et simulation en direct.
function progressGroup(saved) {
  const box = el('div', { className: 'prog-opts', role: 'radiogroup', ariaLabel: 'Effet des barres de progression' });
  const paint = id => { for (const b of box.children) { const on = b.dataset.id === id; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; } };
  const demo = (w, fx) => { const p = el('span', { className: 'pfx' }, el('i', { style: `width:${w}%` })); if (fx) p.dataset.pfx = fx; return p; };
  for (const [id, name, text] of UI_PROGRESS) {
    const b = el('button', { type: 'button', className: 'prog-opt', role: 'radio', onclick: () => {
      paint(id); applyProgress(id);
      saved(api('/api/settings', 'PUT', { progress: id }).then(() => true, err => { toast(err.message, 'error'); return false; }));
    } }, el('strong', { textContent: name }), el('small', { textContent: text }), demo(62, id));
    b.dataset.id = id; box.append(b);
  }
  paint(progressNow());
  const main = el('span', { className: 'pfx' }, el('i', { style: 'width:42%' }));
  const pctOut = el('b', { textContent: '42 %' });
  let timer = null;
  const sim = el('button', { type: 'button', className: 'btn sm', onclick: () => {
    clearInterval(timer); let n = 0;
    timer = setInterval(() => {
      if (!main.isConnected) { clearInterval(timer); return; }
      n += 2; main.firstChild.style.width = n + '%'; pctOut.textContent = n + ' %';
      if (n >= 100) clearInterval(timer);
    }, 60);
  } }, icon('refresh'), 'Simuler');
  const prev = el('div', { className: 'prog-prev' }, el('div', { className: 'row-end' }, el('span', {}, 'Transfert en cours · ', pctOut), sim), main);
  return optionGroup('Barres de progression', 'L’effet des jauges (processeur, mémoire, disque) et des transferts de fichiers. « Simuler » montre le rendu en direct.', box, prev);
}
