'use strict';
/* F4 de l'audit (2/3) : codes de secours de 40 bits, hachés en SHA-256 sans clé. Si db.json fuyait, on pouvait tous les
   retrouver hors ligne. Désormais 80 bits (XXXX-XXXX-XXXX-XXXX), hachés avec une clé tirée de MASTER_KEY.
   Les anciens codes (8 caractères) encore inutilisés continuent de marcher. */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs'), path = require('path');
const { cometssh } = require('./banc/cometssh');

let app, codes = [];
function totp(secret, step = Math.floor(Date.now() / 30000)) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = '';
  for (const c of secret.replace(/=+$/, '')) bits += A.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', key).update(msg).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const login = otp => fetch(app.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: app.base }, body: JSON.stringify({ username: 'admin', password: app.password, otp }) }).then(r => r.status);
const admin = () => JSON.parse(fs.readFileSync(path.join(app.dir, 'data', 'db.json'), 'utf8')).admin;
const sha = c => crypto.createHash('sha256').update(c.toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');

test.before(async () => {
  app = await cometssh(); await app.createAccount(); await app.restart();
  const s = await app.api('/api/account/2fa/start', 'POST', { current: app.password });
  codes = (await app.api('/api/account/2fa/enable', 'POST', { code: totp(s.data.secret) })).data.codes;
});
test.after(async () => { await app?.stop(); });

test('10 codes de 80 bits (XXXX-XXXX-XXXX-XXXX)', () => {
  assert.strictEqual(codes.length, 10);
  for (const c of codes) assert.match(c, /^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/);
  assert.strictEqual(new Set(codes).size, 10);
});

test('db.json ne contient pas le simple SHA-256 des codes (hachage avec clé)', () => {
  const stored = admin().recovery;
  assert.strictEqual(stored.length, 10);
  for (const c of codes) assert.ok(!stored.includes(sha(c)), 'code retrouvable par simple SHA-256');
});

test('un code de secours permet d’entrer, une seule fois ; tiret, espaces et minuscules acceptés', async () => {
  assert.strictEqual(await login(codes[0].toLowerCase().replace(/-/g, ' ')), 200);
  assert.strictEqual(await login(codes[0]), 401, 'code réutilisé');
  assert.strictEqual(admin().recovery.length, 9);
});

test('ancien code de 8 caractères encore inutilisé : accepté une fois (non-régression)', async () => {
  await app.restart(db => { db.admin.recovery.push(sha('ABCD-EFGH')); }, { relogin: false });
  assert.strictEqual(await login('abcd-efgh'), 200);
  assert.strictEqual(await login('ABCD-EFGH'), 401);
});

test('code inventé : refusé', async () => {
  assert.strictEqual(await login('AAAA-BBBB-CCCC-DDDD'), 401);
});
