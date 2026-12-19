'use strict';
/* Réglage « En quittant CometSSH : tout fermer ».
   La page prévient en partant (POST /api/leave). Le navigateur ne distingue pas une fermeture d'un rechargement (F5) :
   on attend donc quelques secondes, et toute nouvelle requête de la même session annule la fermeture.
   Passé ce délai : les terminaux restés sans page sont fermés (au lieu d'attendre 2 minutes), et les connexions SFTP
   de la session aussi. Les terminaux encore affichés dans un autre onglet du navigateur ne sont pas touchés. */
const terminal = require('./terminal');
const sftp = require('./sftp');

const DELAY = 8000;
const timers = new Map();                      // sid → minuteur

function leave(sid) {
  clearTimeout(timers.get(sid));
  const t = setTimeout(() => {
    timers.delete(sid);
    terminal.closeDetached(sid, 'Application fermée : session terminée');
    sftp.closeForSession(sid);
  }, DELAY);
  t.unref?.();
  timers.set(sid, t);
}
// La page est revenue (rechargement, autre onglet) : on ne ferme rien.
function stay(sid) {
  const t = sid && timers.get(sid);
  if (t) { clearTimeout(t); timers.delete(sid); }
}

terminal.onConnect(stay);

module.exports = { leave, stay, DELAY };
