'use strict';
/* M5 de l'audit : un client très lent, ou des milliers de connexions, ne doivent pas épuiser CometSSH. Sans être connecté,
   on pouvait envoyer le corps d'une requête de connexion à raison d'1 octet de temps en temps, sans limite de durée. */
const test = require('node:test');
const assert = require('node:assert');
const net = require('net');
const { cometssh } = require('./banc/cometssh');

let app;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });

// Ouvre une connexion et commence une requête de connexion dont le corps n'arrive jamais en entier.
function requeteLente() {
  const s = net.connect(app.port, '127.0.0.1');
  s.on('error', () => {});
  s.write(`POST /api/login HTTP/1.1\r\nHost: 127.0.0.1:${app.port}\r\nOrigin: ${app.base}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{`);
  return s;
}
const fermee = s => new Promise(ok => { if (s.destroyed) return ok(true); s.on('close', () => ok(true)); });

test('corps de requête qui n’arrive jamais : connexion coupée par CometSSH (≈ 30 s)', { timeout: 60000 }, async () => {
  const s = requeteLente(), t0 = Date.now();
  const coupe = await Promise.race([fermee(s), new Promise(r => setTimeout(() => r(false), 40000))]);
  console.log(`  coupée : ${coupe} après ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  s.destroy();
  assert.ok(coupe, 'connexion lente toujours ouverte après 40 s');
});

test('des milliers de connexions : au-delà de la limite, les nouvelles sont refusées ; CometSSH reste utilisable', { timeout: 60000 }, async () => {
  const socks = [];
  for (let i = 0; i < 1100; i++) socks.push(requeteLente());
  await new Promise(r => setTimeout(r, 1500));
  const refusees = socks.filter(s => s.destroyed).length;
  console.log(`  connexions refusées : ${refusees} sur 1100`);
  for (const s of socks) s.destroy();
  await new Promise(r => setTimeout(r, 500));
  const r = await app.api('/api/me');
  assert.strictEqual(r.status, 200, 'CometSSH doit répondre normalement ensuite');
  assert.ok(refusees >= 50, `${refusees} connexions refusées : aucune limite`);
});

test('un client lent mais réel (corps envoyé en 3 s) est servi normalement (non-régression)', async () => {
  const body = JSON.stringify({ username: 'admin', password: 'mauvais-mot-de-passe' });
  const statut = await new Promise(ok => {
    const s = net.connect(app.port, '127.0.0.1'); let rep = '';
    s.on('data', d => { rep += d; const m = /^HTTP\/1\.1 (\d+)/.exec(rep); if (m) { ok(+m[1]); s.destroy(); } });
    s.write(`POST /api/login HTTP/1.1\r\nHost: 127.0.0.1:${app.port}\r\nOrigin: ${app.base}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n`);
    const parts = body.match(/.{1,10}/g); let i = 0;
    const t = setInterval(() => { s.write(parts[i++]); if (i === parts.length) clearInterval(t); }, 3000 / parts.length);
  });
  assert.strictEqual(statut, 401);
});

test('terminal et requêtes normales après tout ça : fonctionnent (non-régression)', async () => {
  assert.strictEqual((await app.api('/api/hosts')).status, 200);
});
