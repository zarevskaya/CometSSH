'use strict';
/* Faille #2 (suite) : une avalanche d'essais de connexion, venus de nombreuses adresses, ne doit pas paralyser CometSSH.
   Le calcul des mots de passe (scrypt) partage 4 « ouvriers » avec la lecture des fichiers et la résolution des noms :
   s'ils sont tous pris, plus rien n'avance (terminaux, tests de connexion…). */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs'), os = require('os'), path = require('path');
const { cometssh } = require('./banc/cometssh');
const { fauxSsh } = require('./banc/faux-ssh');

let app, ssh, home;
test.before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-cible-'));
  ssh = await fauxSsh({ home });
  app = await cometssh(); await app.createAccount(); await app.restart();
});
test.after(async () => { await app?.stop(); ssh?.close(); fs.rmSync(home, { recursive: true, force: true }); });

// Essai de connexion depuis l'adresse locale 127.0.1.n (chaque essai vient d'une « machine » différente).
const essai = n => new Promise(ok => {
  const body = JSON.stringify({ username: 'admin', password: 'mauvais-' + n });
  const r = http.request({ host: '127.0.0.1', port: app.port, path: '/api/login', method: 'POST', localAddress: `127.0.1.${n}`, agent: false,
    headers: { 'Content-Type': 'application/json', Origin: app.base, 'Content-Length': Buffer.byteLength(body) } },
    res => { res.resume(); res.on('end', () => ok(res.statusCode)); });
  r.on('error', () => ok(0)); r.end(body);
});
// « Tester la connexion » vers le faux serveur désigné par son NOM (localhost) : la résolution du nom passe par les ouvriers.
async function dureeTest() {
  const t = Date.now();
  const r = await app.api('/api/test', 'POST', { name: 't', address: 'localhost', port: ssh.address().port, username: 'u', password: 'secret' });
  return { ms: Date.now() - t, ok: r.data?.ok };
}

test('pendant une avalanche de 120 essais (120 adresses), CometSSH reste réactif', async () => {
  const calme = await dureeTest();
  assert.ok(calme.ok, 'test de connexion au calme');
  const avalanche = Promise.all(Array.from({ length: 120 }, (_, i) => essai(i + 1)));
  await new Promise(r => setTimeout(r, 150));
  const pendant = await dureeTest();
  const statuts = await avalanche;
  const parStatut = statuts.reduce((m, s) => (m[s] = (m[s] || 0) + 1, m), {});
  console.log(`  au calme : ${calme.ms} ms ; pendant l'avalanche : ${pendant.ms} ms ; réponses : ${JSON.stringify(parStatut)}`);
  assert.ok(pendant.ok, 'le test de connexion doit réussir pendant l’avalanche');
  assert.ok(pendant.ms < calme.ms + 1500, `test de connexion ralenti : ${pendant.ms} ms (au calme : ${calme.ms} ms)`);
  assert.ok(!statuts.includes(200) && !statuts.includes(0), 'aucune connexion acceptée, aucune requête perdue');
});

test('après l’avalanche : le vrai utilisateur se connecte normalement', async () => {
  const r = await fetch(app.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: app.base }, body: JSON.stringify({ username: 'admin', password: app.password }) });
  assert.strictEqual(r.status, 200);
});
