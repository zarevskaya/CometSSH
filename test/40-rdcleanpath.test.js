'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const tls = require('node:tls');

// Préparer un environnement minimal pour charger src/rdpgw.js sans démarrer le serveur complet.
process.env.MASTER_KEY = process.env.MASTER_KEY || 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8';
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-rdp-test-'));
process.env.DATA_DIR = tmpData;
const rdpgw = require('../src/rdpgw');

test('ASN.1 DER : encodage et décodage RDCleanPathRequest / Response / Error', () => {
  // Construire manuellement un RDCleanPathRequest conforme à ironrdp-rdcleanpath (version 3390)
  const derLen = n => n < 0x80 ? Buffer.from([n]) : Buffer.from([0x81, n]);
  const wrap = (t, b) => Buffer.concat([Buffer.from([t]), derLen(b.length), b]);
  const x224Req = Buffer.from([0x03, 0x00, 0x00, 0x13, 0x0e, 0xe0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x08, 0x00, 0x03, 0x00, 0x00, 0x00]);
  const reqDer = wrap(0x30, Buffer.concat([
    wrap(0xa0, Buffer.from([0x02, 0x02, 0x0d, 0x3e])), // version = 3390
    wrap(0xa2, wrap(0x0c, Buffer.from('192.168.1.50:3389'))),
    wrap(0xa3, wrap(0x0c, Buffer.from('secret-token-123'))),
    wrap(0xa6, wrap(0x04, x224Req)),
  ]));

  const decoded = rdpgw.decodeRequest(reqDer);
  assert.equal(decoded.version, 3390);
  assert.equal(decoded.destination, '192.168.1.50:3389');
  assert.equal(decoded.proxyAuth, 'secret-token-123');
  assert.deepEqual(decoded.x224, x224Req);

  const fakeCert = Buffer.from([0x30, 0x82, 0x01, 0x00, 0xaa, 0xbb]);
  const x224Resp = Buffer.from([0x03, 0x00, 0x00, 0x13, 0x0e, 0xd0, 0x00, 0x00, 0x12, 0x34, 0x00, 0x02, 0x00, 0x08, 0x00, 0x02, 0x00, 0x00, 0x00]);
  const respDer = rdpgw.encodeResponse({ x224Confirm: x224Resp, certChain: [fakeCert], serverAddr: '192.168.1.50:3389' });
  assert.equal(respDer[0], 0x30);
  // Vérifie que la version 3390 (0x0d 0x3e) est bien en tête dans [0] et server_addr sous le tag [9] (0xa9)
  assert.ok(respDer.includes(Buffer.from([0xa0, 0x04, 0x02, 0x02, 0x0d, 0x3e])));
  assert.ok(respDer.includes(x224Resp));
  assert.ok(respDer.includes(fakeCert));
  assert.ok(respDer.includes(Buffer.concat([Buffer.from([0xa9, 19, 0x0c, 17]), Buffer.from('192.168.1.50:3389')])));

  const errDer = rdpgw.encodeError({ errorCode: 2, httpStatusCode: 502 });
  assert.equal(errDer[0], 0x30);
  assert.ok(errDer.includes(Buffer.from([0xa0, 0x04, 0x02, 0x02, 0x0d, 0x3e])));
  assert.ok(errDer.includes(Buffer.from([0x02, 0x02, 0x01, 0xf6]))); // 502 = 0x01f6
});

test('Relais RDCleanPath : handshake X.224 + upgrade TLS + extraction certificat + relais', async () => {
  // Générer un certificat auto-signé temporaire via openssl pour simuler un serveur Windows RDP
  const keyPath = path.join(tmpData, 'key.pem');
  const certPath = path.join(tmpData, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', keyPath, '-out', certPath, '-days', '1', '-nodes', '-subj', '/CN=rdp-test'], { stdio: 'ignore' });
  const key = fs.readFileSync(keyPath);
  const cert = fs.readFileSync(certPath);

  const x224Confirm = Buffer.from([0x03, 0x00, 0x00, 0x13, 0x0e, 0xd0, 0x00, 0x00, 0x12, 0x34, 0x00, 0x02, 0x00, 0x08, 0x00, 0x02, 0x00, 0x00, 0x00]);

  // Serveur RDP mock : reçoit X.224, renvoie X.224 Confirm, puis passe en TLS et fait écho des octets.
  const rdpServer = net.createServer(sock => {
    sock.once('data', () => {
      sock.write(x224Confirm, () => {
        const tlsSrv = new tls.TLSSocket(sock, { isServer: true, key, cert });
        tlsSrv.on('data', d => tlsSrv.write(Buffer.concat([Buffer.from('ECHO:'), d])));
      });
    });
  });
  await new Promise(r => rdpServer.listen(0, '127.0.0.1', r));
  const rdpPort = rdpServer.address().port;

  // Vérifier issueToken + enabled()
  assert.equal(rdpgw.enabled(), true);
  const tok = rdpgw.issueToken({ sid: 'sid-1', ip: '127.0.0.1', port: rdpPort, servername: '127.0.0.1', destination: `127.0.0.1:${rdpPort}` });
  assert.equal(typeof tok, 'string');
  assert.ok(tok.length >= 32);

  // Tester le handshake complet TCP -> X.224 Confirm -> upgrade TLS -> extraction certificat -> relais chiffré
  const x224Req = Buffer.from([0x03, 0x00, 0x00, 0x13, 0x0e, 0xe0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x08, 0x00, 0x03, 0x00, 0x00, 0x00]);
  const { tlsSock, x224Confirm: gotConfirm, certChain } = await rdpgw.openTcpAndTls('127.0.0.1', rdpPort, '127.0.0.1', x224Req);
  assert.deepEqual(gotConfirm, x224Confirm);
  assert.equal(certChain.length, 1);
  assert.equal(certChain[0][0], 0x30); // Certificat X.509 DER

  const echoed = await new Promise((resolve, reject) => {
    tlsSock.once('data', resolve);
    tlsSock.once('error', reject);
    tlsSock.write(Buffer.from('HELLO-RDP'));
  });
  assert.equal(echoed.toString(), 'ECHO:HELLO-RDP');
  tlsSock.destroy();

  rdpServer.close();
  fs.rmSync(tmpData, { recursive: true, force: true });
});

test('ASN.1 DER : longueurs négatives / piégées rejetées sans boucle infinie', () => {
  // TLV inconnu avec longueur 4 octets à bit de poids fort = 1 (-6 en signé 32 bits) : doit lever une erreur immédiate.
  const evil = Buffer.from([0x30, 0x06, 0x99, 0x84, 0xff, 0xff, 0xff, 0xfa]);
  assert.throws(() => rdpgw.decodeRequest(evil), /Longueur DER invalide|Contenu DER tronqué/);
  const truncated = Buffer.from([0x30, 0x83, 0xff, 0xff, 0xff]);
  assert.throws(() => rdpgw.decodeRequest(truncated), /Contenu DER tronqué/);
});

test('Intégration RDP : relais /jet/rdp, isolation SSH, édition sécurisée, sauvegarde/restauration et Discord chiffré', async () => {
  const WebSocket = require('ws');
  const { cometssh } = require('./banc/cometssh');
  const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-rdp-int-'));
  const keyPath = path.join(certDir, 'key.pem');
  const certPath = path.join(certDir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', keyPath, '-out', certPath, '-days', '1', '-nodes', '-subj', '/CN=rdp-int'], { stdio: 'ignore' });
  const key = fs.readFileSync(keyPath);
  const cert = fs.readFileSync(certPath);
  const x224Confirm = Buffer.from([0x03, 0x00, 0x00, 0x13, 0x0e, 0xd0, 0x00, 0x00, 0x12, 0x34, 0x00, 0x02, 0x00, 0x08, 0x00, 0x02, 0x00, 0x00, 0x00]);
  const rdpServer = net.createServer(sock => {
    sock.once('data', () => {
      sock.write(x224Confirm, () => {
        const tlsSrv = new tls.TLSSocket(sock, { isServer: true, key, cert });
        tlsSrv.on('data', d => tlsSrv.write(Buffer.concat([Buffer.from('OK:'), d])));
      });
    });
  });
  await new Promise(r => rdpServer.listen(0, '127.0.0.1', r));
  const rdpPort = rdpServer.address().port;

  const app = await cometssh();
  try {
    // 1. Création de deux bureaux RDP (un complet, un sans identifiant)
    const c1 = await app.api('/api/hosts', 'POST', {
      kind: 'rdp', name: 'Win11', address: '127.0.0.1', port: rdpPort,
      username: 'alice', domain: 'CORP', rdpPassword: 'secret-rdp-password',
    });
    assert.equal(c1.status, 201);
    assert.equal(c1.data.kind, 'rdp');
    assert.equal(c1.data.hasRdpPassword, true);

    const c2 = await app.api('/api/hosts', 'POST', {
      kind: 'rdp', name: 'WinSansUser', address: '127.0.0.1', port: rdpPort,
    });
    assert.equal(c2.status, 201);
    assert.equal(c2.data.kind, 'rdp');

    // 2. Routes SSH/SFTP/stats rejettent proprement les hôtes RDP
    assert.equal((await app.api(`/api/stats/host/${c1.data.id}`)).status, 400);
    assert.equal((await app.api(`/api/sftp/${c1.data.id}/list`)).status, 400);
    assert.equal((await app.api(`/api/hosts/${c1.data.id}/probe-fp`, 'POST', {})).status, 400);

    // 3. Session RDP + WebSocket /jet/rdp bout en bout + usage unique du jeton
    const sess = await app.api(`/api/hosts/${c1.data.id}/rdp-session`, 'POST', {});
    assert.equal(sess.status, 200);
    assert.equal(sess.data.password, 'secret-rdp-password');
    assert.equal(sess.data.domain, 'CORP');

    const derLen = n => n < 0x80 ? Buffer.from([n]) : Buffer.from([0x81, n]);
    const wrap = (t, b) => Buffer.concat([Buffer.from([t]), derLen(b.length), b]);
    const x224Req = Buffer.from([0x03, 0x00, 0x00, 0x13, 0x0e, 0xe0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x08, 0x00, 0x03, 0x00, 0x00, 0x00]);
    const makeReq = tok => wrap(0x30, Buffer.concat([
      wrap(0xa0, Buffer.from([0x02, 0x02, 0x0d, 0x3e])),
      wrap(0xa2, wrap(0x0c, Buffer.from(sess.data.destination))),
      wrap(0xa3, wrap(0x0c, Buffer.from(tok))),
      wrap(0xa6, wrap(0x04, x224Req)),
    ]));

    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/jet/rdp`, { headers: { Origin: app.base, Cookie: app.cookie() } });
    await new Promise((ok, ko) => { ws.once('open', ok); ws.once('error', ko); });
    const firstResp = await new Promise((ok, ko) => { ws.once('message', ok); ws.once('error', ko); ws.send(makeReq(sess.data.token)); });
    assert.equal(firstResp[0], 0x30);
    assert.ok(firstResp.includes(x224Confirm));
    const echoed = await new Promise((ok, ko) => { ws.once('message', ok); ws.once('error', ko); ws.send(Buffer.from('PING')); });
    assert.equal(echoed.toString(), 'OK:PING');
    ws.close();

    // Réutilisation du même jeton : refusée (erreur 401 DER)
    const ws2 = new WebSocket(`ws://127.0.0.1:${app.port}/jet/rdp`, { headers: { Origin: app.base, Cookie: app.cookie() } });
    await new Promise((ok, ko) => { ws2.once('open', ok); ws2.once('error', ko); });
    const errResp = await new Promise((ok, ko) => { ws2.once('message', ok); ws2.once('error', ko); ws2.send(makeReq(sess.data.token)); });
    assert.ok(errResp.includes(Buffer.from([0x02, 0x02, 0x01, 0x91]))); // 401 = 0x0191
    ws2.close();

    // 4. Sauvegarde et restauration des bureaux RDP + Discord chiffré
    const hookUrl = 'https://discord.com/api/webhooks/123456/super-secret-token';
    const dn = await app.api('/api/notify', 'PUT', { discord: { enabled: true, url: hookUrl } });
    assert.equal(dn.status, 200);
    assert.equal(dn.data.discord.hasUrl, true);
    assert.equal(dn.data.discord.url, undefined);

    const exp = await app.api('/api/backup/export', 'POST', {
      current: app.password,
      passphrase: 'phrase-de-test-solide',
      include: { hosts: true, secrets: true, notify: true },
    });
    assert.equal(exp.status, 200);
    assert.equal(exp.data.hosts.length, 2);
    assert.equal(exp.data.hosts[0].kind, 'rdp');
    assert.equal(exp.data.hosts[0].domain, 'CORP');
    assert.equal(exp.data.notify.discord.url, undefined);
    assert.ok(!JSON.stringify(exp.data).includes('super-secret-token'));

    // Suppression puis restauration : les deux bureaux RDP reviennent intacts avec leur mot de passe
    await app.api(`/api/hosts/${c1.data.id}`, 'DELETE');
    await app.api(`/api/hosts/${c2.data.id}`, 'DELETE');
    const rest = await app.api('/api/backup/restore', 'POST', {
      current: app.password,
      passphrase: 'phrase-de-test-solide',
      file: exp.data,
      restore: { hosts: true, notify: true },
    });
    assert.equal(rest.status, 200, JSON.stringify(rest.data));
    assert.equal(rest.data.added, 2);
    assert.equal(rest.data.incomplete, 0);
    const list = (await app.api('/api/hosts')).data;
    const w1 = list.find(h => h.name === 'Win11');
    const w2 = list.find(h => h.name === 'WinSansUser');
    assert.equal(w1.kind, 'rdp');
    assert.equal(w1.domain, 'CORP');
    assert.equal(w1.hasRdpPassword, true);
    assert.equal(w2.kind, 'rdp');

    // 5. Changer la cible d'un bureau RDP ne transfère pas le mot de passe enregistré
    const moved = await app.api(`/api/hosts/${w1.id}`, 'PUT', {
      kind: 'rdp', name: 'Win11', address: '127.0.0.2', port: rdpPort, username: 'alice', domain: 'CORP',
    });
    assert.equal(moved.status, 200);
    assert.equal(moved.data.hasRdpPassword, false);
  } finally {
    await app.stop();
    rdpServer.close();
    fs.rmSync(certDir, { recursive: true, force: true });
  }
});
