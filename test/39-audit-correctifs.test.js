'use strict';
/* Tests de non-régression pour les correctifs d'audit :
   1. Timeout d'exécution dans archives.exec et timeout d'inactivité sur POST /api/sftp/:id/upload.
   2. Port interne configurable (LISTEN_PORT) et /healthz.
   3. Réponse déjà détruite avant la fin de a.ready dans src/assets.js. */
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const net = require('net');
const { Server, utils } = require('ssh2');
const { cometssh } = require('./banc/cometssh');
const archives = require('../src/archives');
const { serveAsset } = require('../src/assets');

test('archives.exec : rejette et ferme le flux si la commande ne se termine pas avant le délai', async () => {
  let closed = false;
  const fakeStream = Object.assign(new EventEmitter(), {
    stderr: new EventEmitter(),
    resume() {},
    close() { closed = true; },
  });
  const fakeSsh = { exec: (_cmd, cb) => cb(null, fakeStream) };
  await assert.rejects(() => archives.exec(fakeSsh, 'sleep 60', 80), /Délai d’exécution dépassé/);
  assert.ok(closed, 'le flux SSH doit être fermé en cas de timeout');
});

test('archives.exec : une commande qui se termine normalement réussit (non-régression)', async () => {
  const fakeStream = Object.assign(new EventEmitter(), {
    stderr: new EventEmitter(),
    resume() {},
    close() {},
  });
  const fakeSsh = {
    exec: (_cmd, cb) => {
      cb(null, fakeStream);
      setTimeout(() => fakeStream.emit('close', 0), 10);
    },
  };
  await archives.exec(fakeSsh, 'true', 500);
});

test('assets.serveAsset : ne plante pas si la réponse est détruite avant a.ready', async () => {
  const req = { method: 'GET', headers: {} };
  let ended = false, destroyed = false;
  const res = {
    destroyed: true,
    writableEnded: false,
    writeHead() { throw new Error('writeHead ne doit pas être appelé sur une réponse détruite'); },
    end() { ended = true; },
    destroy() { destroyed = true; },
  };
  assert.strictEqual(serveAsset(req, res, '/app.js'), true);
  await new Promise(r => setTimeout(r, 50));
  assert.strictEqual(ended, false);
  assert.strictEqual(destroyed, false);
});

test('LISTEN_PORT libre, /healthz et timeout d’inactivité sur POST /api/sftp/:id/upload', async () => {
  const { STATUS_CODE } = utils.sftp;
  let hostKey; do hostKey = utils.generateKeyPairSync('ed25519').private; while (utils.parseKey(hostKey) instanceof Error);
  let unlinked = 0;
  const srv = new Server({ hostKeys: [hostKey] }, c => {
    c.on('authentication', ctx => ctx.accept());
    c.on('ready', () => c.on('session', accept => {
      accept().on('sftp', ok => {
        const sftp = ok();
        sftp.on('LSTAT', id => sftp.status(id, STATUS_CODE.NO_SUCH_FILE));
        sftp.on('OPEN', id => sftp.handle(id, Buffer.alloc(4)));
        sftp.on('WRITE', id => sftp.status(id, STATUS_CODE.OK));
        sftp.on('CLOSE', id => sftp.status(id, STATUS_CODE.OK));
        sftp.on('REMOVE', id => { unlinked++; sftp.status(id, STATUS_CODE.OK); });
      });
    }));
    c.on('error', () => {});
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const app = await cometssh({ extraEnv: { UPLOAD_IDLE_TIMEOUT: '800' } });
  try {
    // /healthz sur le port éphémère
    const hz = await fetch(`${app.base}/healthz`);
    assert.strictEqual(hz.status, 200);
    assert.strictEqual(await hz.text(), 'ok');

    const h = { name: 'upload-idle', address: '127.0.0.1', port: srv.address().port, username: 'u', password: 'secret' };
    const t = await app.api('/api/test', 'POST', h);
    const id = (await app.api('/api/hosts', 'POST', { ...h, fp: t.data.fp })).data.id;

    // 1) Envoi normal : réussit (non-régression)
    const okUp = await fetch(`${app.base}/api/sftp/${id}/upload?dir=%2Ftmp&name=ok.bin&overwrite=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Origin: app.base, Cookie: app.cookie() },
      body: Buffer.from('bonjour'),
    });
    assert.strictEqual(okUp.status, 201, await okUp.text());

    // 2) Envoi qui se fige en cours de route : connexion coupée par inactivité et fichier partiel supprimé
    const closed = await new Promise(resolve => {
      const s = net.connect(app.port, '127.0.0.1');
      s.on('error', () => {});
      s.on('close', () => resolve(true));
      s.write(`POST /api/sftp/${id}/upload?dir=%2Ftmp&name=lent.bin&overwrite=1 HTTP/1.1\r\n`
        + `Host: 127.0.0.1:${app.port}\r\nOrigin: ${app.base}\r\nCookie: ${app.cookie()}\r\n`
        + `Content-Type: application/octet-stream\r\nContent-Length: 1000\r\n\r\nabc`);
      setTimeout(() => { s.destroy(); resolve(false); }, 3000);
    });
    assert.ok(closed, 'la connexion d’upload inactive doit être coupée');
    await new Promise(r => setTimeout(r, 100));
    assert.ok(unlinked >= 1, 'le fichier partiel doit être supprimé après interruption');
  } finally {
    await app.stop();
    srv.close();
  }
});
