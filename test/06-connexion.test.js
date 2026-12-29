'use strict';
/* Faille #2 de l'audit : le blocage « 5 essais par adresse » ne doit pas se contourner en envoyant les essais en même temps.
   (Chaque scénario redémarre CometSSH : le compteur d'échecs est en mémoire.) */
const test = require('node:test');
const assert = require('node:assert');
const { cometssh } = require('./banc/cometssh');

let app;
test.before(async () => { app = await cometssh(); await app.createAccount(); });   // vrai compte : mot de passe vérifié par scrypt (~0,1 s)
test.after(async () => { await app?.stop(); });

// Requête de connexion « de l'extérieur » (sans session).
const login = (password, extra = {}) => fetch(app.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: app.base }, body: JSON.stringify({ username: 'admin', password, ...extra }) })
  .then(async r => ({ status: r.status, data: await r.json().catch(() => null) }));
const compte = (rs, s) => rs.filter(r => r.status === s).length;

test('20 essais de connexion envoyés en même temps : au plus 5 examinés, les autres refusés', async () => {
  await app.restart();
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => login('mauvais-' + i)));
  assert.ok(compte(rs, 401) <= 5, `${compte(rs, 401)} essais examinés (attendu : 5 au plus) ; statuts : ${rs.map(r => r.status)}`);
  assert.strictEqual(compte(rs, 401) + compte(rs, 429), 20, rs.map(r => r.status).join(','));
  const bon = await login(app.password);
  assert.strictEqual(bon.status, 429, 'adresse bloquée : même le bon mot de passe doit attendre');
});

test('essais un par un : bloqué au 6e, comme avant (non-régression)', async () => {
  await app.restart();
  const rs = [];
  for (let i = 0; i < 6; i++) rs.push(await login('mauvais-' + i));
  assert.deepStrictEqual(rs.map(r => r.status), [401, 401, 401, 401, 401, 429]);
});

test('quelques erreurs puis le bon mot de passe : connexion acceptée, compteur remis à zéro (non-régression)', async () => {
  await app.restart();
  for (let i = 0; i < 3; i++) assert.strictEqual((await login('mauvais')).status, 401);
  assert.strictEqual((await login(app.password)).status, 200);
  for (let i = 0; i < 4; i++) assert.strictEqual((await login('mauvais')).status, 401, 'compteur remis à zéro après la connexion');
});

test('confirmation par mot de passe (actions sensibles) : 20 essais simultanés, au plus 5 examinés', async () => {
  await app.restart();
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => app.api('/api/account/2fa/start', 'POST', { current: 'mauvais-' + i })));
  assert.ok(compte(rs, 401) <= 5, `${compte(rs, 401)} examinés ; statuts : ${rs.map(r => r.status)}`);
  assert.strictEqual(compte(rs, 401) + compte(rs, 429), 20, rs.map(r => r.status).join(','));
});
