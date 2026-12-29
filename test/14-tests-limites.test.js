'use strict';
/* M1 de l'audit (2/2) : « Tester la connexion » n'avait aucune limite. Avec une session, on pouvait balayer tout le réseau
   (des milliers d'adresses et de ports) et en déduire les machines et services ouverts. Désormais : 20 tests par minute. */
const test = require('node:test');
const assert = require('node:assert');
const net = require('net');
const { cometssh } = require('./banc/cometssh');

let app, ferme;
test.before(async () => {
  app = await cometssh();
  // Un port fermé : chaque test échoue tout de suite (« connexion refusée »), comme lors d'un balayage.
  const s = net.createServer(); await new Promise(r => s.listen(0, '127.0.0.1', r)); ferme = s.address().port; s.close();
});
test.after(async () => { await app?.stop(); });

const essai = port => app.api('/api/test', 'POST', { name: 't', address: '127.0.0.1', port, username: 'u', password: 'x' });

test('balayage : au-delà de 20 tests en une minute, les suivants sont refusés avec un message clair', async () => {
  const r = [];
  for (let i = 0; i < 30; i++) r.push(await essai(ferme));
  const refuses = r.filter(x => x.status === 429);
  console.log(`  ${r.length - refuses.length} tests examinés, ${refuses.length} refusés`);
  assert.strictEqual(r.length - refuses.length, 20);
  assert.match(refuses[0].data.error, /tests de connexion/i);
  assert.ok(r.slice(0, 20).every(x => x.status === 200 && x.data.ok === false), 'les 20 premiers : résultat normal');
});

test('pendant ce temps, le reste de CometSSH fonctionne (non-régression)', async () => {
  assert.strictEqual((await app.api('/api/hosts')).status, 200);
  assert.strictEqual((await app.api('/api/me')).status, 200);
});
