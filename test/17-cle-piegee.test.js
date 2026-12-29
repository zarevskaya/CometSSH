'use strict';
/* F2 de l'audit : la clé CometSSH reprise d'une sauvegarde piégée.
   1. Le commentaire de la clé publique pouvait contenir une apostrophe : « Installer la clé » exécutait alors une commande
      choisie par l'auteur du fichier sur le serveur, avec le mot de passe saisi.
   2. La partie publique n'était pas comparée à la partie privée : un fichier pouvait faire installer sur vos serveurs la clé
      publique de quelqu'un d'autre (qui garde la clé privée). */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs'), os = require('os'), path = require('path');
const { utils } = require('ssh2');
const { cometssh } = require('./banc/cometssh');
const { fauxSsh } = require('./banc/faux-ssh');

let app, ssh, home;
test.before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-cible-'));
  ssh = await fauxSsh({ home });
  app = await cometssh();
});
test.after(async () => { await app?.stop(); ssh?.close(); fs.rmSync(home, { recursive: true, force: true }); });

// Sauvegarde chiffrée au format de CometSSH (src/routes/backup.js).
const PASS = 'phrase-de-passe-test';
async function chiffrer(obj) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = await new Promise((ok, ko) => crypto.scrypt(PASS, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 << 20 }, (e, k) => e ? ko(e) : ok(k)));
  const c = crypto.createCipheriv('aes-256-gcm', key, iv), data = Buffer.concat([c.update(JSON.stringify(obj)), c.final()]);
  return { kdf: 'scrypt', N: 2 ** 15, r: 8, p: 1, cipher: 'aes-256-gcm', salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
const ID = '5b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
async function restaurer(cle, port = ssh.address().port) {
  const file = { format: 'cometssh-sauvegarde', version: 1, createdAt: new Date().toISOString(),
    hosts: [{ id: ID, name: 'cible', address: '127.0.0.1', port, username: 'u' }],
    secrets: await chiffrer({ [ID]: { appKey: true }, _cometssh_key: cle }) };
  return app.api('/api/backup/restore', 'POST', { file, restore: { hosts: true }, mode: 'replace', passphrase: PASS, current: app.password });
}
const paire = comment => { const k = utils.generateKeyPairSync('ed25519', { comment }); return { public: k.public.trim(), private: k.private }; };
const cleActuelle = async () => (await app.api('/api/appkey')).data;

test('clé au commentaire piégé : refusée à la restauration, et jamais de commande exécutée sur le serveur', async () => {
  const temoin = path.join(home, 'PIEGE');
  const k = paire('x');
  k.public = k.public.replace(/ x$/, ` x'\${IFS}/dev/null;touch\${IFS}${temoin};echo\${IFS}'`);   // sans espace : passe le contrôle d'origine
  const r = await restaurer(k);
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  assert.ok(!(await cleActuelle()).public.includes("'"), 'clé piégée reprise');
  await app.api('/api/appkey/install', 'POST', { name: 'cible', address: '127.0.0.1', port: ssh.address().port, username: 'u', password: 'secret' });
  assert.ok(!fs.existsSync(temoin), 'commande piégée exécutée sur le serveur');
});

test('commande d’installation : la clé est toujours protégée, même si db.json contient une clé piégée', async () => {
  const temoin = path.join(home, 'PIEGE2');
  await cleActuelle();                                       // crée la clé si besoin
  await app.restart(db => { db.appKey.public += `' /dev/null;touch ${temoin};echo '`; });
  const rep = await app.api('/api/appkey/install', 'POST', { name: 'cible', address: '127.0.0.1', port: ssh.address().port, username: 'u', password: 'secret' });
  console.log('  installation :', JSON.stringify(rep));
  assert.ok(!fs.existsSync(temoin), 'commande piégée exécutée sur le serveur');
});

test('clé substituée (partie publique d’une autre clé) : refusée, la clé d’ici est gardée', async () => {
  await app.restart(db => { delete db.appKey; });
  const avant = (await cleActuelle()).public;
  const a = paire('cometssh'), b = paire('cometssh');
  const r = await restaurer({ public: b.public, private: a.private });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  const apres = (await cleActuelle()).public;
  assert.notStrictEqual(apres, b.public, 'clé publique étrangère reprise');
  assert.strictEqual(apres, avant);
});

test('sauvegarde normale avec sa clé : reprise, et son empreinte est signalée (non-régression)', async () => {
  await app.restart(db => { delete db.appKey; db.hosts = []; });
  const k = paire('cometssh');
  const r = await restaurer(k);
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  const c = await cleActuelle();
  assert.strictEqual(c.public, k.public);
  assert.strictEqual(r.data.appKeyImported, c.fingerprint, 'empreinte de la clé reprise signalée');
});
