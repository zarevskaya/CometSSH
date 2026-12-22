/* ---------- Bouton Retour du navigateur (et du téléphone) ----------
   CometSSH tient sur une seule page : sans ceci, Retour quitte l'application (page vide si l'onglet était neuf).
   Chaque fenêtre ouverte (Paramètres, Tableau de bord, Journal, palette, ajout d'un serveur, confirmations…) et la liste
   des serveurs sur téléphone ajoutent une étape à l'historique : Retour ferme la plus récente.
   Rien d'ouvert : Retour affiche « Appuyez encore… » ; un second appui dans les 3 secondes quitte vraiment.
   Les onglets (terminaux, fichiers, éditeur) n'ajoutent rien : Retour ne ferme jamais un fichier non enregistré.
   Chaque étape porte sa profondeur (n) : 0 = départ, 1 = garde, 2 et plus = fenêtres ouvertes. */
const backNav = (() => {
  const layers = [];           // ouverts, le plus récent à la fin : un <dialog>, ou 'drawer' (liste des serveurs)
  let active = false, depth = 0, skip = 0, exitTimer = 0;
  const drawerOpen = () => document.body.classList.contains('drawer');
  const isOpen = l => l === 'drawer' ? drawerOpen() : l.open && l.isConnected;
  const curStateDepth = () => Number.isInteger(history.state?.cs) ? history.state.cs : 0;
  const push = () => { depth++; history.pushState({ cs: depth }, ''); };
  // Garde : une étape au-dessus du départ, pour qu'un Retour sur l'écran principal reste dans CometSSH.
  function guard() { clearTimeout(exitTimer); exitTimer = 0; if (depth < 1) push(); }
  function close(l) { if (l === 'drawer') closeDrawer(); else l.close(); }

  /* Ajuste l'historique vers la profondeur voulue (1 + nombre de fenêtres ouvertes), sans jamais
     mélanger history.go(-n) (asynchrone) et pushState (synchrone) : tant qu'un history.go est en vol
     (skip > 0), on attend son popstate avant tout nouvel ajustement. De plus, on ne redescend jamais
     sous la garde (cs: 1), ce qui empêche définitivement de reculer jusqu'à about:blank. */
  function syncHistory() {
    if (!active || skip > 0) return;
    clearTimeout(exitTimer); exitTimer = 0;
    const actual = curStateDepth();
    depth = actual;
    const target = 1 + layers.length;
    if (actual < target) {
      for (let i = actual; i < target; i++) push();
    } else if (actual > target) {
      const delta = actual - Math.max(1, target);
      if (delta > 0) { skip++; depth = actual - delta; history.go(-delta); }
    }
  }

  // Compare ce qui est ouvert à ce qu'on suit ; appelé à chaque ouverture ou fermeture.
  function reconcile() {
    if (!active) return;
    for (let i = layers.length - 1; i >= 0; i--) if (!isOpen(layers[i])) layers.splice(i, 1);
    const now = [...document.querySelectorAll('dialog[open]')];
    if (drawerOpen()) now.push('drawer');
    for (const l of now) if (!layers.includes(l)) layers.push(l);
    syncHistory();
  }

  addEventListener('popstate', e => {
    if (!active) return;
    if (skip > 0) {
      skip--;
      depth = Number.isInteger(e.state?.cs) ? e.state.cs : 0;
      if (skip === 0) syncHistory();
      return;
    }
    const n = Number.isInteger(e.state?.cs) ? e.state.cs : 0;
    if (n > depth) {
      const target = Math.max(1, depth);
      if (n > target) { skip++; history.go(target - n); }
      else depth = n;
      return;
    }
    let back = depth - n;
    depth = n;
    while (back-- > 0 && layers.length) close(layers.pop());   // retirée de la liste d'abord : pas de double retour
    if (n === 0 && !layers.length) {
      toast('Appuyez encore sur Retour pour quitter CometSSH', 'info');
      exitTimer = setTimeout(guard, 3000);                     // pas de second appui : la garde revient
    }
  });

  // Deux observateurs : un second observe() sur le même élément remplacerait les options du premier.
  new MutationObserver(reconcile).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  new MutationObserver(reconcile).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // Actif seulement dans l'application (pas sur la connexion ni l'assistant).
  new MutationObserver(() => {
    const app = !$('#app').hidden;
    if (app && !active) {
      active = true; layers.length = 0; skip = 0; depth = 0;
      history.replaceState({ cs: 0 }, '');                     // après un rechargement : on repart d'une base propre
      guard(); reconcile();
    } else if (!app && active) { active = false; clearTimeout(exitTimer); }
  }).observe($('#app'), { attributes: true, attributeFilter: ['hidden'] });
  return { reconcile };
})();
