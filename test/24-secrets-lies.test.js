'use strict';
/* F5 de l'audit : les identifiants chiffrés n'étaient pas liés à leur serveur. Quelqu'un qui peut modifier db.json (sans
   connaître MASTER_KEY) pouvait échanger les « secret » de deux serveurs : le mot de passe de A partait alors vers B.
   Désormais chaque secret porte l'identifiant de son serveur (AES-GCM avec données associées) ; les anciens sont convertis. */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs'), os = require('os'), path = require('path');
const { cometssh } = require('./banc/cometssh');
const { fauxSsh } = require('./banc/faux-ssh');

let app, sshA, sshB, homes = [], A, B, fpB;
const db = () => JSON.parse(fs.readFileSync(path.join(app.dir, 'data', 'db.json'), 'utf8'));
test.before(async () => {
  for (let i = 0; i < 2; i++) homes.push(fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-cible-')));
  sshA = await fauxSsh({ home: homes[0] }); sshB = await fauxSsh({ home: homes[1] });
  app = await cometssh();
  // A : mot de passe « secret » (accepté) ; B : un autre mot de passe.
  const hA = { name: 'A', address: '127.0.0.1', port: sshA.address().port, username: 'u', password: 'secret' };
  const tA = await app.api('/api/test', 'POST', hA);
  A = (await app.api('/api/hosts', 'POST', { ...hA, fp: tA.data.fp })).data.id;
  const hB = { name: 'B', address: '127.0.0.1', port: sshB.address().port, username: 'u', password: 'mot-de-passe-de-B' };
  fpB = (await app.api('/api/test', 'POST', hB)).data.fp;
  B = (await app.api('/api/hosts', 'POST', hB)).data.id;
});
test.after(async () => { await app?.stop(); sshA?.close(); sshB?.close(); for (const h of homes) fs.rmSync(h, { recursive: true, force: true }); });

test('db.json échangé : le mot de passe de A n’est jamais envoyé au serveur B', async () => {
  await app.restart(d => {
    const a = d.hosts.find(h => h.id === A), b = d.hosts.find(h => h.id === B);
    [a.secret, b.secret] = [b.secret, a.secret];
    b.fp = fpB;                                              // empreinte de B confirmée : CometSSH accepte de s'y connecter
  });
  sshB.auths.length = 0;
  await app.api('/api/test', 'POST', { id: B, name: 'B', address: '127.0.0.1', port: sshB.address().port, username: 'u' });
  assert.ok(!sshB.passwords().includes('secret'), 'le mot de passe de A a été envoyé à B');
});

test('identifiants enregistrés : liés à leur serveur (nouveau format, données au format 2)', async () => {
  assert.strictEqual(db().version, 2);
  await app.restart(d => { const a = d.hosts.find(h => h.id === A), b = d.hosts.find(h => h.id === B); [a.secret, b.secret] = [b.secret, a.secret]; });
  for (const h of db().hosts) assert.match(h.secret, /^h1:/, `${h.name} : ${h.secret.slice(0, 10)}…`);
});

test('connexion avec le mot de passe enregistré : marche (non-régression)', async () => {
  const r = await app.api('/api/test', 'POST', { id: A, name: 'A', address: '127.0.0.1', port: sshA.address().port, username: 'u' });
  assert.strictEqual(r.data.ok, true, JSON.stringify(r));
});

test('installation existante (ancien format) : convertie au démarrage, les mots de passe restent valables', async () => {
  // Ancien format : AES-GCM sans données associées, avec la clé tirée de MASTER_KEY et du sel de db.json.
  const d0 = db(), key = crypto.scryptSync(app.masterKey, d0.salt, 32);
  const ancien = obj => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([c.update(JSON.stringify(obj)), c.final()]); return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64'); };
  const vieux = ancien({ password: 'secret' });
  fs.rmSync(path.join(app.dir, 'data', 'db.json.v1.bak'), { force: true });
  await app.restart(d => { d.hosts.find(h => h.id === A).secret = vieux; d.version = 1; });   // données d'une 0.7.0
  assert.match(db().hosts.find(h => h.id === A).secret, /^h1:/, 'converti au démarrage');
  assert.strictEqual(db().version, 2);
  const bak = JSON.parse(fs.readFileSync(path.join(app.dir, 'data', 'db.json.v1.bak'), 'utf8'));
  assert.strictEqual(bak.hosts.find(h => h.id === A).secret, vieux, 'copie de sécurité d’avant la conversion');
  const r = await app.api('/api/test', 'POST', { id: A, name: 'A', address: '127.0.0.1', port: sshA.address().port, username: 'u' });
  assert.strictEqual(r.data.ok, true, JSON.stringify(r));
});

test('après conversion, un secret à l’ancien format glissé dans db.json est refusé', async () => {
  const d0 = db(), key = crypto.scryptSync(app.masterKey, d0.salt, 32);
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(JSON.stringify({ password: 'secret' })), c.final()]);
  await app.restart(d => { const b = d.hosts.find(h => h.id === B); b.secret = Buffer.concat([iv, c.getAuthTag(), data]).toString('base64'); b.fp = fpB; });
  sshB.auths.length = 0;
  await app.api('/api/test', 'POST', { id: B, name: 'B', address: '127.0.0.1', port: sshB.address().port, username: 'u' });
  assert.ok(!sshB.passwords().includes('secret'), 'secret à l’ancien format accepté après conversion');
});
