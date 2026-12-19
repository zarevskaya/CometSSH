'use strict';
/* Assistant .env (Paramètres › Sécurité › Accès réseau) : prépare un fichier .env complet à partir de quelques réponses.
   CometSSH ne modifie jamais lui-même son .env : une session volée ne peut pas changer la configuration réseau.
   La clé de chiffrement (et l'APP_PASSWORD de l'ancien mode) ne quittent jamais le serveur : l'assistant donne une commande
   à coller sur la machine, qui les reprend dans le .env actuel. */
const config = require('../config');
const { db } = require('../store');
const { isHttps, proxyStatus } = require('../net');
const { buildEnv } = require('../envcheck');

const answers = body => (body && typeof body.answers === 'object' && !Array.isArray(body.answers) ? body.answers : {});
// Ancien mode (mot de passe unique, pas encore de compte) : APP_PASSWORD doit rester dans le fichier.
const legacy = () => !!config.APP_PASSWORD && !db.admin;

module.exports = router => {
  // Valeurs actuelles, pour pré-remplir l'assistant.
  router.get('/api/envfile', ({ req, send }) => send(200, {
    domain: config.DOMAIN || '', trustProxy: config.proxySetting.trim(), sshAllow: config.allowList || [],
    puid: process.env.PUID || '1000', pgid: process.env.PGID || '1000',
    https: isHttps(req), proxy: proxyStatus(req), appPassword: legacy(),
  }));

  // Vérifie les réponses et renvoie le fichier (sans la clé) et la commande qui l'installe.
  router.post('/api/envfile/preview', ({ send, body }) => {
    const r = buildEnv(answers(body), { keepAppPassword: legacy() });
    send(r.errors ? 400 : 200, r.errors ? { error: Object.values(r.errors)[0], errors: r.errors } : r);
  });

};
