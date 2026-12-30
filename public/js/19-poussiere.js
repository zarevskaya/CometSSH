/* ---------- Animation de fond derrière l'application ----------
   Version légère de l'animation choisie (02-ciel.js) : moins d'éléments, plus pâles, 30 images par seconde au plus.
   Dessinée dans le fond (#backdrop), par-dessus le fond d'écran s'il y en a un. Elle ne bouge que si on la voit vraiment :
   l'accueil affiché, ou des fenêtres transparentes ; sinon (terminal ouvert, fenêtres opaques) elle reste figée.
   Comme partout : arrêtée si l'onglet est caché ou si l'appareil demande de réduire les animations. */
var dust = (() => {   // var : 03-theme.js le teste (typeof) avant sa création, ce que const interdit
  const back = $('#backdrop'), canvas = el('canvas', { className: 'fx', ariaHidden: 'true' });
  back.append(canvas);
  const html = document.documentElement;
  const seen = () => !$('#app').hidden && (
    !$('#empty').hidden ||
    html.classList.contains('glass') ||
    (html.dataset.sshGlass === '1' && html.dataset.sshAnim !== '0') ||
    (html.dataset.sftpGlass === '1' && html.dataset.sftpAnim !== '0')
  );
  const fx = makeFx(canvas, { light: true, box: back, allowed: seen, fps: 15 });
  let shown = false;
  function update() {
    const app = !$('#app').hidden;
    if (app && !shown) fx.resize();                 // première apparition : dessin à la bonne taille
    shown = app;
    fx.sync();
  }
  // L'accueil apparaît ou disparaît (onglet ouvert ou fermé, connexion), un dialogue plein écran s'ouvre, la transparence ou la couleur change.
  const watch = new MutationObserver(muts => { if (muts.some(m => m.attributeName === 'data-accent' || m.attributeName === 'data-bg')) fx.retint(); update(); });
  watch.observe($('#empty'), { attributes: true, attributeFilter: ['hidden'] });
  watch.observe($('#app'), { attributes: true, attributeFilter: ['hidden'] });
  watch.observe(html, { attributes: true, attributeFilter: ['class', 'data-accent', 'data-bg', 'data-ssh-glass', 'data-sftp-glass', 'data-ssh-anim', 'data-sftp-anim'] });
  for (const d of document.querySelectorAll('dialog.page')) watch.observe(d, { attributes: true, attributeFilter: ['open'] });
  new ResizeObserver(() => { if (shown) fx.resize(); }).observe(back);
  addEventListener('pageidlechange', update);
  motionQuery.addEventListener?.('change', update);
  addEventListener('motionchange', update);
  return { update, retint: fx.retint, setScene: () => { fx.setScene(); update(); } };
})();

// Choix de l'animation (Paramètres › Apparence, ou réglage du serveur au démarrage) : appliqué partout.
function applyFx(id) {
  if (!fxValid(id)) id = 'ciel';
  fxChoice = id; store.set('anim', id);
  sky.setScene(); dust.setScene();
  for (const b of document.querySelectorAll('.fx-card[data-scope="app"]')) { b.setAttribute('aria-checked', b.dataset.fx === id); b.tabIndex = b.dataset.fx === id ? 0 : -1; }
  return id;
}

function applyLoginFx(id) {
  if (id !== 'meme' && !fxValid(id)) id = 'meme';
  loginFxChoice = id; store.set('loginAnim', id);
  sky.setScene();
  return id;
}

// Cartes de choix, chacune avec un aperçu figé de sa scène (dessiné une fois, après quelques instants simulés).
function fxPicker(onPick) {
  const box = el('div', { className: 'fx-pick', role: 'radiogroup', 'aria-label': 'Animation de fond' }, ...FX_LIST.map(([id, label, text]) => {
    const cv = el('canvas', { className: 'fx-mini', ariaHidden: 'true', width: 240, height: 120 });
    const b = el('button', { type: 'button', className: 'fx-card', role: 'radio', onclick: () => onPick(applyFx(id)) },
      cv, el('strong', {}, icon('check'), label), el('small', { textContent: text }));
    b.dataset.fx = id; b.dataset.scope = 'app'; b.setAttribute('aria-checked', id === fxChoice); b.tabIndex = id === fxChoice ? 0 : -1;
    if (id !== 'aucune') {
      try {
        const ctx = cv.getContext('2d'), o = { light: false, glow: () => true, pal: fxPalette() }, sc = FX[id](240, 120, o);
        for (let i = 1; i <= 90; i++) { ctx.clearRect(0, 0, 240, 120); sc.draw(ctx, i * 33, 33); }
      } catch { /* aperçu facultatif */ }
    }
    return b;
  }));
  box.onkeydown = e => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!keys[e.key]) return;
    e.preventDefault();
    const i = FX_LIST.findIndex(([k]) => k === fxChoice), n = FX_LIST.length, next = FX_LIST[(i + keys[e.key] + n) % n][0];
    onPick(applyFx(next)); box.querySelector(`[data-fx="${next}"]`)?.focus();
  };
  return box;
}
