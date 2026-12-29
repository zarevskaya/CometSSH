'use strict';
/* HTTP sans chiffrement (audit M4) — choix de l'utilisateur (2026-12-13) : possible, mais fortement déconseillé hors
   environnement de test ; les risques sont expliqués et la personne peut continuer. Le serveur ne bloque donc rien,
   mais le dit au démarrage. (L'écran d'avertissement du navigateur est vérifié à part, dans un navigateur simulé.) */
const test = require('node:test');
const assert = require('node:assert');
const { cometssh } = require('./banc/cometssh');

let app;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });

test('au démarrage en HTTP : avertissement clair dans les journaux', () => {
  assert.match(app.log(), /HTTP sans chiffrement/);
  assert.match(app.log(), /environnement de test/);
});

test('HTTP reste possible : connexion et utilisation non bloquées', async () => {
  const r = await app.api('/api/me');
  assert.strictEqual(r.status, 200, JSON.stringify(r));
});
