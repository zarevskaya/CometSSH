'use strict';
/* Verrou du compte (choix de l'utilisateur, 2026-12-13) : après 10 échecs en 15 minutes, le compte est verrouillé pour les
   adresses inconnues, même avec le bon mot de passe. Un appareil qui s'est déjà connecté (30 derniers jours) entre toujours.
   Déblocage : bouton dans Paramètres › Sécurité (mot de passe redemandé), ou fichier data/debloquer créé sur le NAS. */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs'), path = require('path');
const { cometssh } = require('./banc/cometssh');

let app;
// Le banc se connecte depuis 127.0.0.1 : c'est l'« appareil connu ».
test.before(async () => { app = await cometssh(); await app.createAccount(); await app.restart(); });
test.after(async () => { await app?.stop(); });

// Essai de connexion depuis 127.0.4.n (une « machine » par n).
const essai = (n, password) => new Promise(ok => {
  const body = JSON.stringify({ username: 'admin', password });
  const r = http.request({ host: '127.0.0.1', port: app.port, path: '/api/login', method: 'POST', localAddress: `127.0.4.${n}`, agent: false,
    headers: { 'Content-Type': 'application/json', Origin: app.base, 'Content-Length': Buffer.byteLength(body) } },
    res => { let d = ''; res.on('data', c => d += c); res.on('end', () => ok({ status: res.statusCode, data: JSON.parse(d || '{}') })); });
  r.on('error', e => ok({ status: 0, data: { error: e.message } })); r.end(body);
});
const connu = () => fetch(app.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: app.base }, body: JSON.stringify({ username: 'admin', password: app.password }) })
  .then(async r => ({ status: r.status, data: await r.json().catch(() => ({})) }));
async function verrouiller() { for (let i = 1; i <= 10; i++) assert.strictEqual((await essai(i, 'mauvais')).status, 401, `essai ${i}`); }

test('9 échecs : pas de verrou, un nouvel appareil avec le bon mot de passe entre (non-régression)', async () => {
  for (let i = 1; i <= 9; i++) await essai(i, 'mauvais');
  assert.strictEqual((await essai(60, app.password)).status, 200);
});

test('10 échecs (10 adresses) : un appareil inconnu est refusé, même avec le bon mot de passe, avec un message clair', async () => {
  await app.restart();
  await verrouiller();
  const r = await essai(61, app.password);
  assert.strictEqual(r.status, 423, JSON.stringify(r));
  assert.match(r.data.error, /verrouillé/);
  assert.match(r.data.error, /debloquer/);
});

test('verrouillé : l’appareil déjà connu entre, et la réponse signale le verrou', async () => {
  const r = await connu();
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  assert.ok(r.data.locked, 'verrou signalé à la connexion');
  const s = await app.api('/api/account');
  assert.ok(s.data.lock?.since, 'verrou visible dans Paramètres › Sécurité');
});

test('le verrou survit à un redémarrage', async () => {
  await app.restart();
  assert.strictEqual((await essai(62, app.password)).status, 423);
});

test('déblocage depuis CometSSH : mot de passe exigé, puis un nouvel appareil entre', async () => {
  assert.notStrictEqual((await app.api('/api/account/unlock', 'POST', { current: 'mauvais' })).status, 200, 'débloqué sans le bon mot de passe');
  const r = await app.api('/api/account/unlock', 'POST', { current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  assert.strictEqual((await app.api('/api/account')).data.lock, null);
  assert.strictEqual((await essai(63, app.password)).status, 200);
});

test('déblocage sur le NAS : fichier data/debloquer, puis supprimé et noté au journal', async () => {
  await verrouiller();
  assert.strictEqual((await essai(64, app.password)).status, 423);
  const f = path.join(app.dir, 'data', 'debloquer');
  fs.writeFileSync(f, '');
  assert.strictEqual((await essai(64, app.password)).status, 200);
  assert.ok(!fs.existsSync(f), 'fichier supprimé');
  assert.match(app.log(), /Compte débloqué/);
});

test('pendant le verrou, les essais des appareils inconnus ne sont pas examinés (et ne bloquent pas leur adresse)', async () => {
  await verrouiller();
  const t = Date.now(), r = await essai(65, 'mauvais');
  assert.strictEqual(r.status, 423);
  assert.ok(Date.now() - t < 80, 'mot de passe vérifié malgré le verrou');
  fs.writeFileSync(path.join(app.dir, 'data', 'debloquer'), '');
  assert.strictEqual((await essai(65, app.password)).status, 200, 'adresse bloquée par les refus du verrou');
});
