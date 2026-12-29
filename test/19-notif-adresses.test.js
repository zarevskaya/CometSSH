'use strict';
/* F7 de l'audit (fin) : Gotify et le serveur d'e-mails pouvaient viser n'importe quelle adresse, y compris les adresses
   réservées (169.254.x : métadonnées cloud, lien local) que CometSSH refuse déjà pour SSH. Désormais refusées aussi ici. */
const test = require('node:test');
const assert = require('node:assert');
const { cometssh } = require('./banc/cometssh');

let app, dernier = 0;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });
async function essai(body) {
  // Le serveur compte ses 3 s depuis l'arrivée de l'essai précédent : on attend 3,5 s après sa réponse (machine chargée).
  const attente = 3500 - (Date.now() - dernier); if (attente > 0) await new Promise(r => setTimeout(r, attente));
  const t = Date.now(), r = await app.api('/api/notify/test', 'POST', body);
  dernier = Date.now();
  return { ...r, ms: Date.now() - t };
}
const JETON = 'AbCdEfGhIjKlMnO';

test('Gotify vers 169.254.169.254 (métadonnées cloud) : refusé tout de suite, sans connexion', async () => {
  const r = await essai({ channel: 'gotify', url: 'https://169.254.169.254', token: JETON });
  assert.notStrictEqual(r.status, 200);
  assert.match(r.data.error, /réservée/, r.data.error);
  assert.ok(r.ms < 1500, `${r.ms} ms : une connexion a été tentée`);
});

test('serveur d’e-mails en 169.254.x : refusé tout de suite', async () => {
  const r = await essai({ channel: 'email', email: { host: '169.254.169.254', port: 587, security: 'none', from: 'moi@exemple.fr', to: ['moi@exemple.fr'] } });
  assert.notStrictEqual(r.status, 200);
  assert.match(r.data.error, /réservée/, r.data.error);
  assert.ok(r.ms < 1500, `${r.ms} ms : une connexion a été tentée`);
});

test('adresse normale (serveur du réseau local) : essayée comme avant (non-régression)', async () => {
  const r = await essai({ channel: 'email', email: { host: '127.0.0.1', port: 1, security: 'none', from: 'moi@exemple.fr', to: ['moi@exemple.fr'] } });
  assert.match(r.data.error, /connexion refusée/, r.data.error);
});
