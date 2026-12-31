'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const wol = require('../src/wol');

test('Wake-on-LAN : validation MAC / broadcast et paquet magique 102 octets', () => {
  assert.equal(wol.cleanMac(''), '');
  assert.equal(wol.cleanMac(null), '');
  assert.equal(wol.cleanMac('aa:bb:cc:dd:ee:ff'), 'AA:BB:CC:DD:EE:FF');
  assert.equal(wol.cleanMac('01-23-45-67-89-ab'), '01:23:45:67:89:AB');
  assert.equal(wol.cleanMac('0123.4567.89ab'), '01:23:45:67:89:AB');
  assert.equal(wol.cleanMac('0123456789ab'), '01:23:45:67:89:AB');
  assert.equal(wol.cleanMac('AA:BB:CC:DD:EE'), null);
  assert.equal(wol.cleanMac('GG:BB:CC:DD:EE:FF'), null);
  assert.equal(wol.cleanMac('AA:BB-CC:DD:EE:FF'), null);

  assert.equal(wol.cleanBroadcast(''), '');
  assert.equal(wol.cleanBroadcast('192.168.1.255'), '192.168.1.255');
  assert.equal(wol.cleanBroadcast('not-an-ip'), null);
  assert.equal(wol.cleanBroadcast('::1'), null);

  const pkt = wol.magicPacket('aa-bb-cc-dd-ee-ff');
  assert.equal(pkt.length, 102);
  assert.deepEqual(pkt.subarray(0, 6), Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]));
  const expectedMac = Buffer.from([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]);
  for (let i = 0; i < 16; i++) {
    assert.deepEqual(pkt.subarray(6 + i * 6, 12 + i * 6), expectedMac);
  }
});

test('Wake-on-LAN : envoi UDP réel du paquet magique vers un récepteur local', async () => {
  const rx = dgram.createSocket('udp4');
  await new Promise(ok => rx.bind(0, '127.0.0.1', ok));
  const port = rx.address().port;
  try {
    const received = new Promise((ok, ko) => {
      const t = setTimeout(() => ko(new Error('Paquet UDP non reçu')), 2000);
      rx.once('message', msg => { clearTimeout(t); ok(msg); });
    });
    const res = await wol.wake('11:22:33:44:55:66', { broadcast: '127.0.0.1', port });
    assert.equal(res.mac, '11:22:33:44:55:66');
    assert.equal(res.broadcast, '127.0.0.1');
    const pkt = await received;
    assert.deepEqual(pkt, wol.magicPacket('11:22:33:44:55:66'));
  } finally {
    rx.close();
  }
});

test('Intégration Wake-on-LAN : ajout/modification SSH & RDP, route /wol, et sauvegarde/restauration', async () => {
  const { cometssh } = require('./banc/cometssh');
  const app = await cometssh();
  try {
    // 1. MAC invalide refusée
    const bad = await app.api('/api/hosts', 'POST', {
      kind: 'rdp', name: 'BadPC', address: '192.168.1.60', port: 3389, mac: 'INVALID',
    });
    assert.equal(bad.status, 400);

    // 2. Bureau RDP avec MAC + broadcast
    const rdp = await app.api('/api/hosts', 'POST', {
      kind: 'rdp', name: 'WinPC', address: '192.168.1.60', port: 3389,
      mac: 'aa-bb-cc-dd-ee-01', wolBroadcast: '127.0.0.1',
    });
    assert.equal(rdp.status, 201);
    assert.equal(rdp.data.mac, 'AA:BB:CC:DD:EE:01');
    assert.equal(rdp.data.wolBroadcast, '127.0.0.1');

    // 3. Serveur SSH sans MAC -> /wol renvoie 400
    const ssh = await app.api('/api/hosts', 'POST', {
      name: 'LinuxSrv', address: '192.168.1.61', port: 22, username: 'root', password: 'secret',
    });
    assert.equal(ssh.status, 201);
    const noMac = await app.api(`/api/hosts/${ssh.data.id}/wol`, 'POST', {});
    assert.equal(noMac.status, 400);

    // 4. Appel /wol sur le bureau RDP avec MAC -> 200
    const sent = await app.api(`/api/hosts/${rdp.data.id}/wol`, 'POST', {});
    assert.equal(sent.status, 200);
    assert.equal(sent.data.ok, true);
    assert.equal(sent.data.mac, 'AA:BB:CC:DD:EE:01');
    assert.equal(sent.data.broadcast, '127.0.0.1');

    // 5. Sauvegarde puis suppression et restauration : mac et wolBroadcast conservés
    const exp = await app.api('/api/backup/export', 'POST', {
      current: app.password,
      passphrase: 'phrase-wol-test',
      include: { hosts: true, secrets: true },
    });
    assert.equal(exp.status, 200);
    const exportedRdp = exp.data.hosts.find(h => h.name === 'WinPC');
    assert.equal(exportedRdp.mac, 'AA:BB:CC:DD:EE:01');
    assert.equal(exportedRdp.wolBroadcast, '127.0.0.1');

    await app.api(`/api/hosts/${rdp.data.id}`, 'DELETE');
    const rest = await app.api('/api/backup/restore', 'POST', {
      current: app.password,
      passphrase: 'phrase-wol-test',
      file: exp.data,
      restore: { hosts: true },
    });
    assert.equal(rest.status, 200, JSON.stringify(rest.data));
    const list = await app.api('/api/hosts');
    const restored = list.data.find(h => h.name === 'WinPC');
    assert.equal(restored.mac, 'AA:BB:CC:DD:EE:01');
    assert.equal(restored.wolBroadcast, '127.0.0.1');

    // 6. Vider la MAC en PUT supprime bien le champ
    const cleared = await app.api(`/api/hosts/${restored.id}`, 'PUT', {
      kind: 'rdp', name: 'WinPC', address: '192.168.1.60', port: 3389, mac: '', wolBroadcast: '',
    });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.data.mac, undefined);
    assert.equal(cleared.data.wolBroadcast, undefined);
  } finally {
    await app.stop();
  }
});
