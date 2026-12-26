/* ---------- Fond d'écran (Paramètres › Apparence) ----------
   Une image envoyée au serveur (JPEG, PNG ou WebP, 5 Mo au plus), la même sur tous les appareils.
   Supporte les deux emplacements : application ('app') et page de connexion ('login'). */
function rangeRow(label, { min, max, step, value, fmt, onInput, onChange }) {
  const out = el('output', { className: 'range-val', textContent: fmt(value) });
  const r = el('input', { type: 'range', min, max, step, value, 'aria-label': label });
  r.oninput = () => { out.textContent = fmt(+r.value); onInput?.(+r.value); };
  r.onchange = () => onChange(+r.value);
  return el('label', { className: 'range-row' }, el('span', { className: 'range-end', textContent: label }), r, out);
}

function wallpaperGroup(saved, { slot = 'app', onUpdate = null } = {}) {
  const isLogin = slot === 'login';
  const endpoint = isLogin ? '/api/wallpaper/login' : '/api/wallpaper';
  const state = isLogin ? loginFond : fond;
  const applyFn = isLogin ? applyLoginFond : applyFond;
  const dimKey = isLogin ? 'loginFondSombre' : 'fondSombre';
  const blurKey = isLogin ? 'loginFondFlou' : 'fondFlou';
  const resKey = isLogin ? 'fondConnexion' : 'fond';

  const prev = el('div', { className: 'wp-prev', role: 'img', 'aria-label': isLogin ? 'Aperçu du fond de connexion' : 'Aperçu du fond d’écran' });
  prev.dataset.slot = slot;
  const none = el('span', { className: 'wp-none', textContent: 'Aucune image' });
  const picker = el('input', { type: 'file', accept: WP_TYPES.join(','), hidden: true });
  const choose = el('button', { type: 'button', className: 'btn sm', onclick: () => picker.click() }, icon('upload'), 'Choisir une image…');
  const drop = el('button', { type: 'button', className: 'btn sm ghost', onclick: remove }, icon('trash'), 'Retirer le fond d’écran');
  const msg = el('small', { 'aria-live': 'polite' });
  const putSetting = (k, v) => saved(api('/api/settings', 'PUT', { [k]: v }).then(() => true, err => { toast(err.message, 'error'); return false; }));
  const rangeList = [
    rangeRow('Assombrir', { min: 0, max: 80, step: 5, value: state.sombre, fmt: n => n + ' %',
      onInput: n => { applyFn({ sombre: n }); onUpdate?.(); }, onChange: n => putSetting(dimKey, applyFn({ sombre: n }).sombre) }),
  ];
  if (!antiCoil()) rangeList.push(
    rangeRow('Flou', { min: 0, max: 24, step: 1, value: state.flou, fmt: n => n ? String(n) : 'Net',
      onInput: n => { applyFn({ flou: n }); onUpdate?.(); }, onChange: n => putSetting(blurKey, applyFn({ flou: n }).flou) }));
  const ranges = el('div', { className: 'wp-ranges' }, ...rangeList);
  const paint = () => {
    prev.replaceChildren(...(state.img ? [] : [none]));
    drop.hidden = !state.img; ranges.hidden = !state.img;
    choose.lastChild.textContent = state.img ? 'Changer d’image…' : 'Choisir une image…';
    applyFn();
    onUpdate?.();
  };
  picker.onchange = () => { const f = picker.files[0]; picker.value = ''; if (f) send(f); };
  async function send(f) {
    if (!WP_TYPES.includes(f.type)) { msg.textContent = 'Format non pris en charge : choisissez une image JPEG, PNG ou WebP.'; return; }
    if (f.size > WP_MAX) { msg.textContent = `Image trop lourde (${(f.size / 1048576).toFixed(1).replace('.', ',')} Mo) : 5 Mo au plus.`; return; }
    msg.textContent = 'Envoi de l’image…'; choose.disabled = true;
    const data = await new Promise((ok, ko) => {
      const rd = new FileReader();
      rd.onload = () => ok(String(rd.result).replace(/^data:[^,]*,/, '')); rd.onerror = () => ko(new Error('Image illisible'));
      rd.readAsDataURL(f);
    }).catch(err => { msg.textContent = err.message; return null; });
    if (data === null) { choose.disabled = false; return; }
    const done = api(endpoint, 'PUT', { data }).then(r => { applyFn({ img: r[resKey] }); msg.textContent = ''; paint(); return true; },
      err => { msg.textContent = err.message; return false; }).finally(() => { choose.disabled = false; });
    saved(done);
  }
  function remove() {
    saved(api(endpoint, 'DELETE').then(() => { applyFn({ img: null }); paint(); return true; }, err => { toast(err.message, 'error'); return false; }));
  }
  paint();
  const title = isLogin ? 'Fond d’écran de la page de connexion' : 'Fond d’écran';
  const desc = isLogin
    ? 'Image affichée derrière la fenêtre de connexion (visible avant authentification).'
    : 'Une image derrière l’application, visible autour des terminaux, sur l’accueil et à travers les fenêtres si vous les rendez transparentes. Gardée sur le serveur : la même sur tous vos appareils, et dans la sauvegarde avec les réglages.';
  return el('div', { className: 'set-group' },
    el('div', { className: 'set-row-head' }, el('h3', { textContent: title }), el('p', { textContent: desc })),
    el('div', { className: 'wp-set' }, prev,
      el('div', { className: 'wp-side' }, el('div', { className: 'row-end' }, choose, drop), el('small', { textContent: 'JPEG, PNG ou WebP, 5 Mo au plus.' }), msg, ranges, picker)));
}
