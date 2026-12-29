'use strict';
/* M2 de l'audit : un serveur surveillé (compromis) renvoie des journaux piégés. Leur analyse ne doit jamais figer CometSSH.
   On appelle directement l'analyse (src/stats.js), comme le fait la surveillance toutes les 5 minutes. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
// Copie jetable du code (le stockage crée son dossier data/ à côté : jamais celui du projet).
const copie = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-test-stats-'));
fs.cpSync(path.join(__dirname, '..', 'src'), path.join(copie, 'src'), { recursive: true });
fs.symlinkSync(path.join(__dirname, '..', 'node_modules'), path.join(copie, 'node_modules'));
process.env.MASTER_KEY ||= require('crypto').randomBytes(32).toString('hex');
const { analyse } = require(path.join(copie, 'src', 'stats'));
test.after(() => fs.rmSync(copie, { recursive: true, force: true }));

const now = Math.floor(Date.now() / 1000);
const reponse = (fw, auth = []) => [`@now ${now} +0000`, '@who root 0 root', '@jauth', ...auth, '@jfw', ...fw, '@f2b', '@ports', '0.0.0.0:22', '@end'].join('\n');
const chrono = f => { const t = process.hrtime.bigint(); const r = f(); return { r, ms: Number(process.hrtime.bigint() - t) / 1e6 }; };

test('une ligne géante de pare-feu (4 Mo, « SRC=» répété sans « DPT=») : analysée en moins d’une seconde', () => {
  const ligne = `${now} kernel: ` + 'SRC=1.2.3.4 '.repeat(4e6 / 12);
  const { ms } = chrono(() => analyse(reponse([ligne]), 'root'));
  console.log(`  ligne géante : ${ms.toFixed(0)} ms`);
  assert.ok(ms < 1000, `${ms.toFixed(0)} ms`);
});

test('des milliers de lignes piégées de 2 Ko (4 Mo au total) : moins d’une seconde', () => {
  const ligne = `${now} kernel: ` + 'SRC=1.2.3.4 '.repeat(170);
  const auth = `${now} sshd[1]: ` + 'Failed password for x '.repeat(90);
  const { ms } = chrono(() => analyse(reponse(Array(1000).fill(ligne), Array(1000).fill(auth)), 'root'));
  console.log(`  lignes piégées : ${ms.toFixed(0)} ms`);
  assert.ok(ms < 1000, `${ms.toFixed(0)} ms`);
});

test('journaux normaux : mêmes résultats qu’avant (non-régression)', () => {
  const fw = [];
  for (let p = 1; p <= 10; p++) fw.push(`${now} kernel: [UFW BLOCK] IN=eth0 OUT= MAC=00 SRC=203.0.113.9 DST=192.168.1.20 LEN=40 PROTO=TCP SPT=4444 DPT=${1000 + p} WINDOW=1024`);
  fw.push(`${now} kernel: [UFW BLOCK] IN=eth0 SRC=198.51.100.7 DST=192.168.1.20 PROTO=UDP SPT=53 DPT=5353 LEN=20`);
  const auth = [];
  for (let i = 0; i < 25; i++) auth.push(`${now} sshd[2]: Failed password for root from 203.0.113.50 port 5${i} ssh2`);
  auth.push(`${now} sshd[3]: Accepted password for root from 203.0.113.50 port 6000 ssh2`);
  auth.push(`${now} useradd[4]: new user: name=pirate, UID=1001`);
  const r = analyse(reponse(fw, auth), 'root');
  assert.strictEqual(r.fw.blocked, 11);
  assert.strictEqual(r.fw.sources, 2);
  assert.deepStrictEqual(r.fw.scans, [{ ip: '203.0.113.9', ports: 10, n: 10, public: true }]);
  assert.strictEqual(r.ssh.failed, 25);
  assert.strictEqual(r.level, 'alert');
  assert.ok(r.findings.some(f => /Balayage de ports/.test(f.text)));
  assert.ok(r.findings.some(f => /Compte créé : pirate/.test(f.text)));
  assert.ok(r.findings.some(f => /Connexion réussie de root depuis 203\.0\.113\.50 après 25 échecs/.test(f.text)));
});

test('une ligne longue mais légitime (≈ 1,5 Ko) est encore comprise', () => {
  const ligne = `${now} kernel: [UFW BLOCK] ` + 'OPT=' + 'x'.repeat(1400) + ' SRC=203.0.113.9 DST=10.0.0.1 PROTO=TCP DPT=22';
  const r = analyse(reponse([ligne]), 'root');
  assert.strictEqual(r.fw.blocked, 1);
});
