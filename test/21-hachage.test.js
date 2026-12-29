'use strict';
/* F4 de l'audit (1/3) : le mot de passe était haché avec scrypt N=2^15, r=8, p=1, sous la recommandation OWASP.
   Désormais N=2^15, r=8, p=3 (équivalent recommandé, même mémoire : 32 Mo). Un compte existant est converti à la connexion. */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs'), path = require('path');
const { cometssh } = require('./banc/cometssh');

let app;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });
const admin = () => JSON.parse(fs.readFileSync(path.join(app.dir, 'data', 'db.json'), 'utf8')).admin;
const login = password => fetch(app.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: app.base }, body: JSON.stringify({ username: 'admin', password }) }).then(r => r.status);

test('compte créé : haché avec les nouveaux réglages (p = 3)', async () => {
  await app.createAccount();
  assert.deepStrictEqual(admin().kdf, { N: 32768, r: 8, p: 3 });
  assert.strictEqual(await login(app.password), 200);
});

test('compte haché avec les anciens réglages : la connexion marche, puis il est converti', async () => {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(app.password, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 << 20 });
  await app.restart(db => { db.admin = { user: 'admin', salt: salt.toString('base64'), hash: hash.toString('base64') }; }, { relogin: false });
  assert.strictEqual(admin().kdf, undefined);
  assert.strictEqual(await login('mauvais-mot-de-passe'), 401, 'mauvais mot de passe : refusé, sans conversion');
  assert.strictEqual(admin().kdf, undefined);
  assert.strictEqual(await login(app.password), 200);
  assert.deepStrictEqual(admin().kdf, { N: 32768, r: 8, p: 3 }, 'converti à la connexion');
  assert.notStrictEqual(admin().hash, hash.toString('base64'));
  assert.strictEqual(await login(app.password), 200, 'connexion après conversion');
  assert.strictEqual(await login('mauvais-mot-de-passe'), 401);
});

test('changer de mot de passe : nouveaux réglages, et l’ancien mot de passe ne marche plus (non-régression)', async () => {
  const nouveau = 'un-autre-mot-de-passe-solide';
  await app.restart();                                       // le banc se reconnecte (session pour l'API)
  const r = await app.api('/api/account', 'PUT', { password: nouveau, current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  assert.deepStrictEqual(admin().kdf, { N: 32768, r: 8, p: 3 });
  assert.strictEqual(await login(app.password), 401);
  assert.strictEqual(await login(nouveau), 200);
});
