'use strict';
/* F4 de l'audit (3/3) : MASTER_KEY n'était contrôlée que par sa longueur ; « aaaa…a » était acceptée sans un mot.
   Désormais une clé trop simple est signalée (au démarrage et dans Paramètres › Sécurité). CometSSH démarre quand même :
   changer de clé rendrait illisibles les identifiants déjà enregistrés. */
const test = require('node:test');
const assert = require('node:assert');
const { cometssh } = require('./banc/cometssh');

async function avecCle(cle, verifier) {
  const app = await cometssh({ extraEnv: { MASTER_KEY: cle } });
  try { await verifier(app); } finally { await app.stop(); }
}

for (const [nom, cle] of [['une seule lettre répétée', 'a'.repeat(40)], ['un motif répété', 'abcd'.repeat(10)], ['peu de caractères différents', '0123456'.repeat(6)]])
  test(`clé trop simple (${nom}) : CometSSH démarre, mais la signale`, () => avecCle(cle, async app => {
    assert.match(app.log(), /MASTER_KEY.*(trop simple|faible)/i);
    const r = await app.api('/api/account');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.network.weakKey, true);
  }));

test('clé aléatoire (openssl rand -hex 32) : aucun avertissement (non-régression)', () =>
  avecCle(require('crypto').randomBytes(32).toString('hex'), async app => {
    assert.doesNotMatch(app.log(), /MASTER_KEY/);
    assert.ok(!(await app.api('/api/account')).data.network.weakKey);
  }));

test('clé aléatoire en base64 : aucun avertissement (non-régression)', () =>
  avecCle(require('crypto').randomBytes(32).toString('base64'), async app => {
    assert.ok(!(await app.api('/api/account')).data.network.weakKey);
  }));
