'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const WebSocket = require('ws');
const { cometssh } = require('./banc/cometssh');

test('Intégration VNC : relais /jet/vnc, actifs /vnc/core/rfb.js, isolation SSH et sauvegarde/restauration', async () => {
  // Faux serveur VNC local (envoie la bannière RFB puis renvoie tout ce qu'il reçoit préfixé par "VNC:")
  const vncServer = net.createServer(sock => {
    sock.write('RFB 003.008\n');
    sock.on('data', d => sock.write(Buffer.concat([Buffer.from('VNC:'), d])));
  });
  await new Promise(r => vncServer.listen(0, '127.0.0.1', r));
  const vncPort = vncServer.address().port;

  const app = await cometssh();
  try {
    // 1. Actif noVNC servi à la demande + blocage traversée de chemin
    const rfbAsset = await fetch(`${app.base}/vnc/core/rfb.js`);
    assert.equal(rfbAsset.status, 200);
    assert.match(rfbAsset.headers.get('content-type') || '', /javascript/);
    const traversal = await fetch(`${app.base}/vnc/../package.json`);
    assert.notEqual(traversal.status, 200);

    // 2. Création d'un bureau VNC avec mot de passe chiffré et MAC WoL
    const created = await app.api('/api/hosts', 'POST', {
      kind: 'vnc',
      name: 'PiConsole',
      address: '127.0.0.1',
      port: vncPort,
      vncPassword: 'secret-vnc-password',
      mac: 'aa:bb:cc:dd:ee:02',
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.kind, 'vnc');
    assert.equal(created.data.hasVncPassword, true);
    assert.equal(created.data.vncPassword, undefined);
    assert.equal(created.data.mac, 'AA:BB:CC:DD:EE:02');

    // 3. Isolation SSH : SFTP, stats et empreinte SSH refusent un bureau VNC
    const sftp = await app.api(`/api/sftp/${created.data.id}/list`);
    assert.equal(sftp.status, 400);
    const probe = await app.api(`/api/hosts/${created.data.id}/probe-fp`, 'POST', {});
    assert.equal(probe.status, 400);

    // 4. Jeton de session VNC + relais WebSocket ↔ TCP
    const sess = await app.api(`/api/hosts/${created.data.id}/vnc-session`, 'POST', {});
    assert.equal(sess.status, 200);
    assert.ok(sess.data.token);
    assert.equal(sess.data.wsPath, '/jet/vnc');
    assert.equal(sess.data.password, 'secret-vnc-password');

    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/jet/vnc?token=${encodeURIComponent(sess.data.token)}`, {
      headers: { Origin: app.base, Cookie: app.cookie() },
    });
    const banner = await new Promise((ok, ko) => {
      ws.once('message', ok);
      ws.once('error', ko);
    });
    assert.equal(banner.toString(), 'RFB 003.008\n');
    const echoed = await new Promise((ok, ko) => {
      ws.once('message', ok);
      ws.once('error', ko);
      ws.send(Buffer.from('RFB 003.008\n'));
    });
    assert.equal(echoed.toString(), 'VNC:RFB 003.008\n');
    ws.close();

    // 5. Réutilisation du même jeton : refusée (connexion fermée avant upgrade)
    await assert.rejects(
      new Promise((ok, ko) => {
        const ws2 = new WebSocket(`ws://127.0.0.1:${app.port}/jet/vnc?token=${encodeURIComponent(sess.data.token)}`, {
          headers: { Origin: app.base, Cookie: app.cookie() },
        });
        ws2.once('open', () => { ws2.close(); ok(); });
        ws2.once('error', ko);
      })
    );

    // 6. Sauvegarde et restauration : kind: 'vnc', vncPassword et mac conservés
    const exp = await app.api('/api/backup/export', 'POST', {
      current: app.password,
      passphrase: 'phrase-vnc-test',
      include: { hosts: true, secrets: true },
    });
    assert.equal(exp.status, 200);
    assert.equal(exp.data.hosts[0].kind, 'vnc');
    assert.ok(!JSON.stringify(exp.data).includes('secret-vnc-password'));

    await app.api(`/api/hosts/${created.data.id}`, 'DELETE');
    const rest = await app.api('/api/backup/restore', 'POST', {
      current: app.password,
      passphrase: 'phrase-vnc-test',
      file: exp.data,
      restore: { hosts: true },
    });
    assert.equal(rest.status, 200, JSON.stringify(rest.data));
    const restored = (await app.api('/api/hosts')).data.find(h => h.name === 'PiConsole');
    assert.equal(restored.kind, 'vnc');
    assert.equal(restored.hasVncPassword, true);
    assert.equal(restored.mac, 'AA:BB:CC:DD:EE:02');

    // 7. Changer la cible d'un bureau VNC ne transfère pas le mot de passe enregistré
    const moved = await app.api(`/api/hosts/${restored.id}`, 'PUT', {
      kind: 'vnc', name: 'PiConsole', address: '127.0.0.2', port: vncPort,
    });
    assert.equal(moved.status, 200);
    assert.equal(moved.data.hasVncPassword, false);
  } finally {
    await app.stop();
    vncServer.close();
  }
});
