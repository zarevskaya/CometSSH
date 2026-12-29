'use strict';
/* M3 de l'audit : avec DOMAIN, CometSSH reconnaissait comme « reverse proxy » toute adresse 172.16.0.0/12. N'importe quel
   conteneur du NAS (ou une machine du réseau en 172.x) pouvait alors annoncer une fausse adresse (X-Forwarded-For) et
   contourner le blocage après 5 échecs. Désormais : seulement le NAS lui-même et le réseau Docker de CometSSH. */
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const path = require('path');
const { containerSubnets } = require('../src/util');

// Lit la configuration dans un processus à part, avec le .env voulu ; dit quelles adresses sont reconnues comme proxy.
function reconnues(env, ips) {
  const code = `const c = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'config'))}), net = require('net');
    console.log(JSON.stringify(${JSON.stringify(ips)}.map(ip => !!c.PROXIES && c.PROXIES.check(ip, net.isIP(ip) === 6 ? 'ipv6' : 'ipv4'))));`;
  const out = execFileSync(process.execPath, ['-e', code], { env: { PATH: process.env.PATH, MASTER_KEY: 'k'.repeat(16) + require('crypto').randomBytes(16).toString('hex'), ...env } });
  return Object.fromEntries(ips.map((ip, i) => [ip, JSON.parse(out)[i]]));
}

test('avec DOMAIN : un autre conteneur (172.20.0.9) ou une machine en 172.x n’est PAS pris pour le proxy', () => {
  const r = reconnues({ DOMAIN: 'ssh.exemple.fr' }, ['172.20.0.9', '172.31.255.1', 'fd12::5', '192.168.1.50', '10.0.0.7']);
  assert.deepStrictEqual(r, { '172.20.0.9': false, '172.31.255.1': false, 'fd12::5': false, '192.168.1.50': false, '10.0.0.7': false });
});

test('avec DOMAIN : le NAS lui-même (127.0.0.1, ::1) reste reconnu (non-régression)', () => {
  assert.deepStrictEqual(reconnues({ DOMAIN: 'ssh.exemple.fr' }, ['127.0.0.1', '::1']), { '127.0.0.1': true, '::1': true });
});

test('TRUST_PROXY explicite, et sans DOMAIN : inchangés (non-régression)', () => {
  assert.deepStrictEqual(reconnues({ DOMAIN: 'ssh.exemple.fr', TRUST_PROXY: '172.20.0.9' }, ['172.20.0.9', '127.0.0.1']), { '172.20.0.9': true, '127.0.0.1': false });
  assert.deepStrictEqual(reconnues({}, ['127.0.0.1', '172.20.0.9']), { '127.0.0.1': false, '172.20.0.9': false });
});

test('dans Docker : le réseau de CometSSH est reconnu, qu’il soit en 172.x ou en 192.168.x (proxy par 127.0.0.1 ou réseau commun)', () => {
  const eth = (address, cidr) => ({ eth0: [{ address, cidr, family: 'IPv4', internal: false }], lo: [{ address: '127.0.0.1', cidr: '127.0.0.1/8', family: 'IPv4', internal: true }] });
  assert.deepStrictEqual(containerSubnets(eth('192.168.20.2', '192.168.20.2/24'), true), ['192.168.20.0/24']);
  assert.deepStrictEqual(containerSubnets(eth('172.18.0.2', '172.18.0.2/16'), true), ['172.18.0.0/16']);
  assert.deepStrictEqual(containerSubnets(eth('172.18.0.2', '172.18.0.2/16'), false), [], 'hors Docker : rien');
});

// Diagnostic de Paramètres › Sécurité pour une requête venue d'une adresse donnée, avec X-Forwarded-For.
function diagnostic(env, direct) {
  const code = `const { proxyStatus } = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'net'))});
    console.log(JSON.stringify(proxyStatus({ socket: { remoteAddress: ${JSON.stringify(direct)} }, headers: { 'x-forwarded-for': '198.51.100.4' } })));`;
  return JSON.parse(execFileSync(process.execPath, ['-e', code], { env: { PATH: process.env.PATH, MASTER_KEY: require('crypto').randomBytes(32).toString('hex'), ...env } }));
}

test('proxy dans un autre réseau Docker (172.19.0.5) : signalé, avec la plage de ce réseau à ajouter (stable aux redémarrages)', () => {
  const d = diagnostic({ DOMAIN: 'ssh.exemple.fr' }, '172.19.0.5');
  assert.strictEqual(d.level, 'warn');
  assert.match(d.text, /TRUST_PROXY=172\.19\.0\.0\/16/);
});

test('proxy sur une autre machine (192.168.1.2) : la ligne proposée reste son adresse (non-régression)', () => {
  assert.match(diagnostic({ DOMAIN: 'ssh.exemple.fr' }, '192.168.1.2').text, /TRUST_PROXY=192\.168\.1\.2 dans/);
});
