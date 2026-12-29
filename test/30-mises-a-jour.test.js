'use strict';
/* Mises à jour en attente : lues sur le serveur en lecture seule (liste déjà tenue par le système, jamais rafraîchie ni
   installée par CometSSH). apt (Debian, Ubuntu), dnf (Fedora, Rocky, Alma), apk (Alpine) ; redémarrage nécessaire. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const copie = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-test-maj-'));
fs.cpSync(path.join(__dirname, '..', 'src'), path.join(copie, 'src'), { recursive: true });
fs.symlinkSync(path.join(__dirname, '..', 'node_modules'), path.join(copie, 'node_modules'));
process.env.MASTER_KEY ||= require('crypto').randomBytes(32).toString('hex');
const { parseUpdates, addUpdates, analyse, UPDATES } = require(path.join(copie, 'src', 'stats'));
const { updateNotice } = require(path.join(copie, 'src', 'monitor'));
test.after(() => fs.rmSync(copie, { recursive: true, force: true }));

const APT = [
  'Inst libssl3 [3.0.11-1~deb12u1] (3.0.11-1~deb12u2 Debian-Security:12/stable-security [amd64])',
  'Inst openssl [3.0.11-1~deb12u1] (3.0.11-1~deb12u2 Debian-Security:12/stable-security [amd64])',
  'Inst tzdata [2024a-0+deb12u1] (2024b-0+deb12u1 Debian:12.7/stable [all])',
  'Inst linux-image-6.1.0-26-amd64 (6.1.112-1 Debian-Security:12/stable-security [amd64])',   // nouveau paquet : pas une mise à jour
  'Conf libssl3 (3.0.11-1~deb12u2 Debian-Security:12/stable-security [amd64])',
];
const sortie = (...l) => ['@upd', ...l, '@end'].join('\n');
const secu = (n = 0) => analyse(['@now 1797200000 +0000', '@who root 0 root', '@jauth', '@jfw', '@f2b', '@ports', '@end'].join('\n'), 'root');

test('apt : mises à jour comptées, celles de sécurité reconnues, nouveaux paquets ignorés', () => {
  const u = parseUpdates(sortie('mgr apt', 'age 1797100000', ...APT.map(l => 'pkg ' + l)));
  assert.strictEqual(u.manager, 'apt');
  assert.strictEqual(u.total, 3);
  assert.strictEqual(u.security, 2);
  assert.strictEqual(u.listAt, 1797100000 * 1000);
  assert.deepStrictEqual(u.packages.slice(0, 2), [{ name: 'libssl3', security: true }, { name: 'openssl', security: true }]);
  assert.strictEqual(u.reboot, false);
});

test('Ubuntu : « -security » dans l’origine', () => {
  const u = parseUpdates(sortie('mgr apt', 'pkg Inst curl [7.81.0-1ubuntu1.15] (7.81.0-1ubuntu1.16 Ubuntu:22.04/jammy-security [amd64])', 'pkg Inst vim [2:8.2] (2:8.2.1 Ubuntu:22.04/jammy-updates [amd64])'));
  assert.strictEqual(u.total, 2); assert.strictEqual(u.security, 1);
});

test('dnf : liste et avis de sécurité', () => {
  const u = parseUpdates(sortie('mgr dnf', 'pkg openssl-libs.x86_64', 'pkg kernel.x86_64', 'pkg vim-minimal.x86_64', 'sec openssl-libs-3.0.7-25.el9.x86_64', 'sec kernel-5.14.0-427.el9.x86_64'));
  assert.strictEqual(u.total, 3); assert.strictEqual(u.security, 2);
});

test('apk : liste sans classement sécurité (Alpine ne le dit pas)', () => {
  const u = parseUpdates(sortie('mgr apk', 'pkg busybox-1.36.1-r20 x86_64 {busybox} (GPL-2.0-only) [upgradable from: busybox-1.36.1-r19]'));
  assert.strictEqual(u.total, 1); assert.strictEqual(u.security, null);
});

test('redémarrage nécessaire, avec les paquets qui le demandent', () => {
  const u = parseUpdates(sortie('mgr apt', 'reboot', 'rpkg linux-image-6.1.0-26-amd64', 'rpkg libc6'));
  assert.strictEqual(u.reboot, true); assert.deepStrictEqual(u.rebootPkgs, ['linux-image-6.1.0-26-amd64', 'libc6']);
});

test('système non reconnu ou section absente : rien (pas de faux « à jour »)', () => {
  assert.strictEqual(parseUpdates(sortie()), null);
  assert.strictEqual(parseUpdates('@end'), null);
});

test('réponse piégée : liste énorme analysée vite, noms coupés, liste affichée bornée', () => {
  const l = Array(19000).fill('pkg Inst ' + 'x'.repeat(500) + ' [1] (2 Debian-Security:12/stable-security [amd64])');
  const t = Date.now(), u = parseUpdates(sortie('mgr apt', ...l, ...Array(5000).fill('rpkg ' + 'y'.repeat(1500))));
  assert.ok(Date.now() - t < 1000, (Date.now() - t) + ' ms');
  assert.strictEqual(u.total, 19000);
  assert.ok(u.packages.length <= 50);
  assert.ok(u.packages.every(p => p.name.length <= 100));
  assert.ok(u.rebootPkgs.length <= 20 && u.rebootPkgs.every(n => n.length <= 100));
});

test('constats : sécurité = « à surveiller » avec « Que faire ? » ; autres = simple information ; redémarrage', () => {
  const d = secu();
  addUpdates(d, parseUpdates(sortie('mgr apt', ...APT.map(l => 'pkg ' + l), 'reboot')));
  const s = d.findings.find(f => f.key === 'updates:apt');
  assert.strictEqual(s.level, 'warn'); assert.match(s.text, /2 mises à jour de sécurité en attente \(sur 3\)/);
  assert.strictEqual(s.kind, 'window'); assert.strictEqual(s.n, 2);
  assert.strictEqual(d.findings.find(f => f.key === 'reboot:apt').level, 'warn');
  assert.strictEqual(d.level, 'warn');
  assert.strictEqual(d.updates.total, 3);
  const d2 = secu();
  addUpdates(d2, parseUpdates(sortie('mgr apt', 'pkg ' + APT[2])));
  assert.deepStrictEqual(d2.findings.map(f => [f.level, f.key]), [['info', undefined]]);
  assert.match(d2.findings[0].text, /1 mise à jour en attente, aucune de sécurité/);
  assert.strictEqual(d2.level, 'ok');
  const d3 = secu(); addUpdates(d3, null);
  assert.strictEqual(d3.updates, null); assert.deepStrictEqual(d3.findings, []);
});

test('liste vieille de plus de 7 jours : signalée (le décompte peut être incomplet)', () => {
  const d = secu();
  addUpdates(d, parseUpdates(sortie('mgr apt', 'age ' + Math.floor((Date.now() - 10 * 86400e3) / 1000))));
  assert.ok(d.findings.some(f => f.level === 'info' && /date de 10 jours/.test(f.text)));
});

test('le script lancé sur le serveur : lecture seule, et compris tel quel (faux apt-get)', () => {
  // Hors simulation apt-get -s, aucun mot qui installe, met à jour ou rafraîchit quoi que ce soit.
  const reste = UPDATES.replace(/apt-get -s[^\n]*/g, '').replace(/check-update|updateinfo/g, '');
  assert.ok(!/\b(update|upgrade|install|makecache|reboot -|add)\b/.test(reste.replace(/echo reboot|reboot-required|"reboot/g, '')), 'commande qui modifie le serveur');
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-test-majbin-'));
  try {
    fs.writeFileSync(path.join(bin, 'apt-get'), `#!/bin/sh\ncase "$*" in *-s*) printf '%s\\n' ${APT.map(l => `'${l}'`).join(' ')};; *) echo INTERDIT >&2; exit 9;; esac\n`, { mode: 0o755 });
    const out = execFileSync('sh', ['-s'], { input: UPDATES, env: { PATH: bin + ':/usr/bin:/bin', LC_ALL: 'C' } }).toString();
    const u = parseUpdates(out + '\n@end');
    assert.strictEqual(u.manager, 'apt'); assert.strictEqual(u.total, 3); assert.strictEqual(u.security, 2);
  } finally { fs.rmSync(bin, { recursive: true, force: true }); }
});

test('notification : une seule par serveur tant que les mises à jour de sécurité attendent, réarmée une fois installées', () => {
  const k = {}, h = { name: 'NAS', address: '192.168.1.20' };
  const up = n => ({ manager: 'apt', total: n + 1, security: n, reboot: false, rebootPkgs: [] });
  const m = updateNotice(k, h, up(2));
  assert.match(m.title, /NAS : 2 mises à jour de sécurité/);
  assert.strictEqual(updateNotice(k, h, up(3)), null, 'déjà signalé');
  assert.strictEqual(updateNotice(k, h, up(0)), null); assert.ok(!k.upd);
  assert.ok(updateNotice(k, h, up(1)), 'réarmée');
  assert.match(updateNotice({}, h, { manager: 'apt', total: 0, security: 0, reboot: true, rebootPkgs: ['libc6'] }).title, /redémarrage/);
  assert.strictEqual(updateNotice({}, h, null), null);
});
