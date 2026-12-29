'use strict';
/* Faille #2 (suite) : limiter par COMPTE, pas seulement par adresse. Un attaquant aux nombreuses adresses (5 essais chacune)
   est arrêté : au-delà de 10 échecs en 15 minutes, verrou pour les appareils inconnus (détail : test 15) ; les appareils
   déjà connus entrent toujours, avec une vérification toutes les 2 secondes au plus. */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { cometssh } = require('./banc/cometssh');

let app;
test.before(async () => { app = await cometssh(); await app.createAccount(); await app.restart(); });
test.after(async () => { await app?.stop(); });

// Essai depuis l'adresse locale 127.0.2.n ; renvoie le statut et l'instant de la réponse.
const essai = (n, password) => new Promise(ok => {
  const body = JSON.stringify({ username: 'admin', password });
  const r = http.request({ host: '127.0.0.1', port: app.port, path: '/api/login', method: 'POST', localAddress: `127.0.2.${n}`, agent: false,
    headers: { 'Content-Type': 'application/json', Origin: app.base, 'Content-Length': Buffer.byteLength(body) } },
    res => { res.resume(); res.on('end', () => ok({ status: res.statusCode, at: Date.now() })); });
  r.on('error', () => ok({ status: 0, at: Date.now() })); r.end(body);
});

test('après 10 échecs sur le compte (10 adresses), les nouvelles adresses sont refusées sans examen (verrou, voir test 15)', async () => {
  for (let i = 1; i <= 10; i++) assert.strictEqual((await essai(i, 'mauvais')).status, 401);
  const rs = await Promise.all([11, 12, 13, 14].map(n => essai(n, 'mauvais')));
  assert.deepStrictEqual(rs.map(r => r.status), [423, 423, 423, 423]);
});

// L'appareil déjà connu (le banc s'est connecté depuis 127.0.0.1) : ses essais restent possibles, mais espacés.
const connu = password => fetch(app.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: app.base }, body: JSON.stringify({ username: 'admin', password }) })
  .then(r => ({ status: r.status, at: Date.now() }));

test('appareil connu, pendant le verrou : ses essais ratés sont espacés de 2 secondes', async () => {
  const t0 = Date.now();
  const rs = await Promise.all([1, 2, 3].map(() => connu('mauvais')));
  const examines = rs.filter(r => r.status === 401).sort((a, b) => a.at - b.at);
  console.log(`  réponses : ${rs.map(r => `${r.status} à ${((r.at - t0) / 1000).toFixed(1)} s`).join(', ')}`);
  assert.ok(examines.length >= 1);
  /* Le serveur espace de 2 s le DÉBUT de chaque vérification ; la réponse arrive après le hachage (environ 200 ms, plus si la
     machine est chargée). D'où une marge sur chaque intervalle, et l'étalement total contrôlé à part. Sans ralentissement,
     les trois réponses arriveraient en moins d'une seconde. */
  for (let i = 1; i < examines.length; i++) assert.ok(examines[i].at - examines[i - 1].at >= 1400, `${examines[i].at - examines[i - 1].at} ms d’intervalle`);
  if (examines.length > 1) assert.ok(examines.at(-1).at - examines[0].at >= (examines.length - 1) * 2000 - 500, 'étalement total trop court');
});

test('pendant ce temps, le vrai utilisateur se connecte depuis son appareil connu', async () => {
  const t0 = Date.now(), r = await connu(app.password);
  assert.strictEqual(r.status, 200);
  assert.ok(r.at - t0 < 15000, 'attente raisonnable');
});

test('après une connexion réussie : de nouveau sans attente (non-régression)', async () => {
  const t0 = Date.now(), r = await connu('mauvais');
  assert.strictEqual(r.status, 401);
  assert.ok(r.at - t0 < 1500, `attente de ${r.at - t0} ms`);
});
