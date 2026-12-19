/* CometSSH installable comme application (PWA) : sur téléphone, tablette ou ordinateur.
   Le script hors ligne (sw.js) ne garde que la page « injoignable » : rien de vos serveurs n'est stocké sur l'appareil. */
let installPrompt = null;   // proposition d'installation du navigateur, gardée pour le bouton de Paramètres
const appRefresh = new Set();   // blocs « Application » affichés, mis à jour quand l'état change

if ('serviceWorker' in navigator && window.isSecureContext) {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}), { once: true });
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; appRefresh.forEach(f => f()); });
addEventListener('appinstalled', () => { installPrompt = null; appRefresh.forEach(f => f()); toast('CometSSH est installé : retrouvez-le parmi vos applications', 'ok'); });

const appStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const appIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// Bloc de Paramètres › Cet appareil : installer CometSSH, ou expliquer comment le faire selon le navigateur.
function appGroup() {
  const slot = el('div', { className: 'app-install' });
  const note = (cls, ico, text, act) => el('div', { className: 'note ' + cls }, icon(ico), el('span', { className: 'nt', textContent: text }), act || '');
  const paint = () => {
    if (!slot.isConnected && slot.dataset.shown) { appRefresh.delete(paint); return; }
    slot.dataset.shown = '1';
    if (appStandalone()) return slot.replaceChildren(note('ok', 'check', 'Vous utilisez CometSSH comme application installée sur cet appareil.'));
    if (!window.isSecureContext) return slot.replaceChildren(note('warn', 'lock',
      'L’installation demande une connexion HTTPS. Ouvrez CometSSH par votre nom de domaine (réglage DOMAIN, derrière votre reverse proxy) pour pouvoir l’installer.'));
    if (installPrompt) {
      const b = el('button', { type: 'button', className: 'btn primary' }, icon('download'), el('span', { textContent: 'Installer l’application' }));
      b.onclick = async () => {
        const p = installPrompt; if (!p) return;
        installPrompt = null; b.disabled = true;
        try { await p.prompt(); await p.userChoice; } catch {}
        paint();
      };
      return slot.replaceChildren(el('div', { className: 'app-row' },
        el('img', { src: '/icons/icon-192.png', alt: '', width: 44, height: 44 }),
        el('span', { className: 'hl' }, el('strong', { textContent: 'CometSSH' }), el('small', { textContent: 'Icône sur l’écran d’accueil, ouverture en plein écran, mises à jour automatiques.' })),
        b));
    }
    slot.replaceChildren(note('idle', appIos() ? 'phone' : 'info', appIos()
      ? 'Sur iPhone ou iPad : dans Safari, touchez le bouton Partager puis « Sur l’écran d’accueil ».'
      : 'Utilisez le menu de votre navigateur : « Installer l’application » ou « Ajouter à l’écran d’accueil ». Si vous ne le voyez pas, CometSSH est peut-être déjà installé sur cet appareil.'));
  };
  appRefresh.add(paint);
  paint();
  return group('Application sur cet appareil',
    'Installez CometSSH comme une application : une icône sur l’écran d’accueil et une fenêtre sans barre d’adresse. Vos identifiants restent sur le serveur, rien n’est copié sur l’appareil.',
    slot);
}
