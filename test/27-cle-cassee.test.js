'use strict';
/* La bibliothèque ssh2 fabrique environ une fois sur 200 une clé ed25519 illisible (un octet en moins). CometSSH vérifie
   désormais chaque clé qu'il crée, et au démarrage remplace une clé illisible qui ne sert à aucun serveur (sinon : signalée). */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs'), path = require('path');
const { utils } = require('ssh2');
const { cometssh } = require('./banc/cometssh');

const PRELOAD = { NODE_OPTIONS: `--require ${path.join(__dirname, 'banc', 'cle-cassee.js')}` };
let app;
test.afterEach(async () => { await app?.stop(); app = null; });
const db = () => JSON.parse(fs.readFileSync(path.join(app.dir, 'data', 'db.json'), 'utf8'));
const cle = () => {                                       // partie privée enregistrée (chiffrée avec MASTER_KEY)
  const d = db(), key = crypto.scryptSync(app.masterKey, d.salt, 32), b = Buffer.from(d.appKey.secret, 'base64');
  const dc = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); dc.setAuthTag(b.subarray(12, 28));
  return { public: d.appKey.public, private: JSON.parse(Buffer.concat([dc.update(b.subarray(28)), dc.final()])).private };
};
const lisible = k => { const p = utils.parseKey(k.private); return !(p instanceof Error) && p.getPublicSSH().toString('base64') === k.public.split(' ')[1]; };
const sceller = (app, obj) => {
  const d = db(), key = crypto.scryptSync(app.masterKey, d.salt, 32), iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj)), c.final()]); return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
};
const casse = () => { for (;;) { const k = utils.generateKeyPairSync('ed25519', { comment: 'cometssh' }); if (utils.parseKey(k.private) instanceof Error) return k; } };

test('nouvelle clé : ssh2 en rate deux d’affilée, CometSSH en garde une lisible', async () => {
  app = await cometssh({ extraEnv: { ...PRELOAD, CLES_CASSEES: '2' } });
  const r = await app.api('/api/appkey');
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.ok(lisible(cle()), 'clé CometSSH illisible enregistrée');
});

test('installation existante, clé illisible qui ne sert à aucun serveur : remplacée au démarrage', async () => {
  app = await cometssh();
  await app.api('/api/appkey');
  const k = casse();
  await app.restart(d => { d.appKey = { public: k.public.trim(), secret: sceller(app, { private: k.private }), createdAt: '2026-12-01T00:00:00.000Z' }; });
  assert.notStrictEqual(db().appKey.public, k.public.trim(), 'clé illisible gardée');
  assert.ok(lisible(cle()));
  assert.match(app.log(), /Clé CometSSH illisible/);
});

test('clé illisible utilisée par un serveur : gardée, mais signalée (journal et écran)', async () => {
  app = await cometssh();
  await app.api('/api/appkey');
  const h = await app.api('/api/hosts', 'POST', { name: 'S', address: '127.0.0.1', port: 22, username: 'u', appKey: true });
  assert.strictEqual(h.status, 201, JSON.stringify(h.data));
  const k = casse();
  await app.restart(d => { d.appKey = { public: k.public.trim(), secret: sceller(app, { private: k.private }), createdAt: '2026-12-01T00:00:00.000Z' }; });
  assert.strictEqual(db().appKey.public, k.public.trim(), 'clé remplacée alors qu’un serveur l’utilise');
  assert.match(app.log(), /Clé CometSSH illisible/);
  assert.strictEqual((await app.api('/api/appkey')).data.broken, true);
});

test('clé lisible : inchangée au redémarrage (non-régression)', async () => {
  app = await cometssh();
  const avant = (await app.api('/api/appkey')).data.public;
  await app.restart();
  assert.strictEqual(db().appKey.public, avant);
  assert.ok(!(await app.api('/api/appkey')).data.broken);
  assert.doesNotMatch(app.log(), /Clé CometSSH illisible/);
});
