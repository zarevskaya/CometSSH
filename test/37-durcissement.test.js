'use strict';
/* Durcissements sécurité et fiabilité :
   1. AES-256-GCM : refus des tags tronqués (< 16 o) et IV invalides dans les sauvegardes et db.json.
   2. Sauvegardes : KDF scrypt p=3 à l'export, rétrocompatibilité p=1 à la lecture, restauration notifications avec pick:[].
   3. Notifications : l'ajout d'un destinataire e-mail demande la confirmation d'identité.
   4. Confirmation : limite aussi par session (une session rejouée depuis plusieurs IP reste bloquée après 5 échecs).
   5. Réseau : X-Forwarded-For validé comme IP, sameOrigin tolère la casse et :443.
   6. Parseur stats : @toString / @constructor ne plantent pas l'analyse.
   7. Archives : chemin relatif avec « : » préfixé par « ./ » pour tar.
   8. SFTP upload sans écrasement : un lien symbolique cassé existant est refusé (409) sans être supprimé. */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const http = require('http');
const path = require('path');
const { execFileSync } = require('child_process');
const { Server, utils } = require('ssh2');
const { cometssh } = require('./banc/cometssh');
const archives = require('../src/archives');

const PHRASE = 'phrase-de-passe-solide-37';

let app;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });

test('sauvegarde : export chiffré en scrypt p=3, tag GCM tronqué (4 octets) et IV invalide refusés', async () => {
  const exp = await app.api('/api/backup/export', 'POST', { include: { settings: true }, encryptAll: true, passphrase: PHRASE, current: app.password });
  assert.strictEqual(exp.status, 200, JSON.stringify(exp.data));
  assert.strictEqual(exp.data.sealed.p, 3, 'les nouveaux exports doivent utiliser p=3');

  // Tag tronqué à 4 octets : Node.js l'accepterait sans authTagLength: 16.
  const truncated = structuredClone(exp.data);
  truncated.sealed.tag = Buffer.from(truncated.sealed.tag, 'base64').subarray(0, 4).toString('base64');
  const r1 = await app.api('/api/backup/open', 'POST', { file: truncated, passphrase: PHRASE });
  assert.strictEqual(r1.status, 400, 'un tag GCM tronqué à 4 octets doit être refusé');

  // IV de mauvaise longueur (8 octets au lieu de 12).
  const badIv = structuredClone(exp.data);
  badIv.sealed.iv = Buffer.from(badIv.sealed.iv, 'base64').subarray(0, 8).toString('base64');
  const r2 = await app.api('/api/backup/open', 'POST', { file: badIv, passphrase: PHRASE });
  assert.strictEqual(r2.status, 400);

  // Sauvegarde intacte : ouverte normalement (non-régression).
  const ok = await app.api('/api/backup/open', 'POST', { file: exp.data, passphrase: PHRASE });
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.data));
});

test('sauvegarde : ancien format p=1 toujours lisible, et restauration notifications avec pick:[] acceptée', async () => {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(PHRASE, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 << 20 });
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const inner = { settings: { theme: 'ocean' } };
  const data = Buffer.concat([c.update(JSON.stringify(inner)), c.final()]);
  const legacy = {
    format: 'cometssh-sauvegarde', version: 1, createdAt: new Date().toISOString(),
    sealed: { kdf: 'scrypt', N: 2 ** 15, r: 8, p: 1, cipher: 'aes-256-gcm',
      salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') },
  };
  const opened = await app.api('/api/backup/open', 'POST', { file: legacy, passphrase: PHRASE });
  assert.strictEqual(opened.status, 200, JSON.stringify(opened.data));
  assert.strictEqual(opened.data.settings.theme, 'ocean');

  const notifyFile = {
    format: 'cometssh-sauvegarde', version: 1, createdAt: new Date().toISOString(),
    hosts: [], notify: { events: { down: true, security: true, disk: true, backup: true, updates: true } },
  };
  const rest = await app.api('/api/backup/restore', 'POST', { file: notifyFile, restore: { hosts: true, notify: true }, pick: [], current: app.password });
  assert.strictEqual(rest.status, 200, JSON.stringify(rest.data));
});

test('notifications e-mail : ajouter un destinataire demande la confirmation d’identité', async () => {
  const init = await app.api('/api/notify', 'PUT', {
    email: { enabled: true, host: 'smtp.exemple.fr', port: 587, security: 'starttls', user: 'moi@exemple.fr', password: 'secret-smtp',
      from: 'moi@exemple.fr', to: ['moi@exemple.fr'] },
    current: app.password,
  });
  assert.strictEqual(init.status, 200, JSON.stringify(init.data));

  // Sans mot de passe : ajout d'un second destinataire refusé (403 confirm: true).
  const addNoAuth = await app.api('/api/notify', 'PUT', { email: { to: ['moi@exemple.fr', 'intrus@evil.test'] } });
  assert.strictEqual(addNoAuth.status, 403, JSON.stringify(addNoAuth));
  assert.strictEqual(addNoAuth.data.confirm, true);

  // Avec mot de passe : accepté (non-régression).
  const addOk = await app.api('/api/notify', 'PUT', { email: { to: ['moi@exemple.fr', 'collegue@exemple.fr'] }, current: app.password });
  assert.strictEqual(addOk.status, 200, JSON.stringify(addOk.data));
});

test('parseur stats : @toString et @constructor dans la sortie distante ne plantent pas l’analyse', () => {
  const statsPath = JSON.stringify(path.join(app.dir, 'src', 'stats'));
  const code = `const stats = require(${statsPath});
    const m = stats.parseMetrics('@os\\nLinux\\n@toString\\nbonjour\\n@constructor\\npiege\\n@end\\n');
    const s = stats.analyse('@now 1700000000 +0000\\n@who root 0 root\\n@toString\\nligne\\n@__proto__\\nautre\\n@end\\n', 'root');
    console.log(JSON.stringify({ linux: m.linux, user: s.user }));`;
  const r = JSON.parse(execFileSync(process.execPath, ['-e', code], {
    cwd: app.dir,
    env: { PATH: process.env.PATH, MASTER_KEY: app.masterKey },
  }));
  assert.deepStrictEqual(r, { linux: false, user: 'root' });
});

test('archives : chemin relatif avec « : » préfixé par « ./ » pour tar', () => {
  const cmd = archives.commands.extract('tar.gz', 'hote:archive.tar.gz', 'hote:dest');
  assert.match(cmd, /tar -xf '\.\/hote:archive\.tar\.gz' -C '\.\/hote:dest'/);
});

test('réseau : X-Forwarded-For invalide ignoré, ::ffff: nettoyé, sameOrigin tolère casse et :443, fd00:ec2::254 refusé', () => {
  const netPath = JSON.stringify(path.join(__dirname, '..', 'src', 'net'));
  const code = `(async () => {
    const n = require(${netPath});
    const sshDenied = await n.resolveTarget('[fd00:ec2::254]').then(() => false, e => /réservée/.test(e.message));
    const notifyDenied = !!(await n.reservedTarget('fd00:ec2::254'));
    console.log(JSON.stringify({
      badXff: n.clientIp({ socket: { remoteAddress: '::ffff:127.0.0.1' }, headers: { 'x-forwarded-for': 'pas-une-ip;evil' } }),
      mappedXff: n.clientIp({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '::ffff:198.51.100.7' } }),
      upperPort: n.sameOrigin({ headers: { host: 'SSH.EXEMPLE.FR:443', origin: 'https://ssh.exemple.fr' } }),
      wrongOrigin: n.sameOrigin({ headers: { host: 'ssh.exemple.fr', origin: 'https://evil.fr' } }),
      httpOnDomain: n.sameOrigin({ headers: { host: 'ssh.exemple.fr', origin: 'http://ssh.exemple.fr' } }),
      sshDenied, notifyDenied,
    }));
  })();`;
  const r = JSON.parse(execFileSync(process.execPath, ['-e', code], {
    env: { PATH: process.env.PATH, MASTER_KEY: crypto.randomBytes(32).toString('hex'), DOMAIN: 'ssh.exemple.fr' },
  }));
  assert.deepStrictEqual(r, {
    badXff: '127.0.0.1', mappedXff: '198.51.100.7', upperPort: true, wrongOrigin: false, httpOnDomain: false,
    sshDenied: true, notifyDenied: true,
  });
});

test('SFTP upload sans écrasement : lien cassé (409) ou concurrence (wx) ne suppriment jamais l’existant', async () => {
  const { STATUS_CODE } = utils.sftp;
  let unlinked = 0, raceMode = false;
  let key; do key = utils.generateKeyPairSync('ed25519').private; while (utils.parseKey(key) instanceof Error);
  const srv = new Server({ hostKeys: [key] }, c => {
    c.on('authentication', ctx => ctx.accept());
    c.on('ready', () => c.on('session', accept => {
      accept().on('sftp', ok => {
        const sftp = ok();
        sftp.on('LSTAT', (id) => raceMode ? sftp.status(id, STATUS_CODE.NO_SUCH_FILE) : sftp.attrs(id, { mode: 0o120777, size: 0, uid: 0, gid: 0, atime: 0, mtime: 0 }));
        sftp.on('OPEN', (id) => sftp.status(id, STATUS_CODE.FAILURE));   // simule EEXIST sur flags:'wx'
        sftp.on('REMOVE', (id) => { unlinked++; sftp.status(id, STATUS_CODE.OK); });
      });
    }));
    c.on('error', () => {});
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  try {
    const h = { name: 'sftp-test', address: '127.0.0.1', port: srv.address().port, username: 'u', password: 'secret' };
    const t = await app.api('/api/test', 'POST', h);
    const id = (await app.api('/api/hosts', 'POST', { ...h, fp: t.data.fp })).data.id;
    const upload = () => fetch(`${app.base}/api/sftp/${id}/upload?dir=%2Ftmp&name=lien-casse&overwrite=0`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Origin: app.base, Cookie: app.cookie() },
      body: Buffer.from('nouveau contenu'),
    });
    // 1) lstat détecte le lien symbolique cassé → 409, aucun unlink.
    assert.strictEqual((await upload()).status, 409);
    assert.strictEqual(unlinked, 0);
    // 2) Concurrence : lstat ne voit rien, puis open(wx) échoue → erreur sans jamais appeler REMOVE.
    raceMode = true;
    assert.notStrictEqual((await upload()).status, 201);
    assert.strictEqual(unlinked, 0, 'REMOVE ne doit pas être appelé quand open(wx) a refusé d’ouvrir');
  } finally { srv.close(); }
});

test('confirmation : limite par session même depuis des adresses IP différentes', async () => {
  const cookie = app.cookie();
  const postFrom = (n, current) => new Promise(ok => {
    const body = JSON.stringify({ current });
    const req = http.request({
      host: '127.0.0.1', port: app.port, path: '/api/appkey/regenerate', method: 'POST', localAddress: `127.0.5.${n}`, agent: false,
      headers: { 'Content-Type': 'application/json', Origin: app.base, Cookie: cookie, 'Content-Length': Buffer.byteLength(body) },
    }, res => { res.resume(); res.on('end', () => ok(res.statusCode)); });
    req.on('error', () => ok(0));
    req.end(body);
  });
  const st = [];
  for (let i = 1; i <= 6; i++) st.push(await postFrom(i, 'mauvais-' + i));
  assert.deepStrictEqual(st, [401, 401, 401, 401, 401, 429]);
});
