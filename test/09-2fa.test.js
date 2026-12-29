'use strict';
/* F3 de l'audit : avec la double authentification active, la page de connexion ne doit pas révéler si le mot de passe est bon.
   Avant : un bon mot de passe sans code obtenait « saisissez le code », un mauvais « mot de passe incorrect ». */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { cometssh } = require('./banc/cometssh');

let app, secours = [];

// Code TOTP (RFC 6238), comme une application d'authentification.
function totp(secret, step = Math.floor(Date.now() / 30000)) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = '';
  for (const c of secret.replace(/=+$/, '')) bits += A.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', key).update(msg).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const login = body => fetch(app.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: app.base }, body: JSON.stringify({ username: 'admin', ...body }) })
  .then(async r => ({ status: r.status, data: await r.json().catch(() => null) }));

test.before(async () => {
  app = await cometssh(); await app.createAccount(); await app.restart();
  const s = await app.api('/api/account/2fa/start', 'POST', { current: app.password });
  assert.strictEqual(s.status, 200, JSON.stringify(s));
  const e = await app.api('/api/account/2fa/enable', 'POST', { code: totp(s.data.secret) });
  assert.strictEqual(e.status, 200, JSON.stringify(e));
  secours = e.data.codes;
});
test.after(async () => { await app?.stop(); });

test('sans code : la réponse est identique, que le mot de passe soit bon ou faux', async () => {
  const bon = await login({ password: app.password }), faux = await login({ password: 'mauvais-mot-de-passe' });
  assert.deepStrictEqual(faux, bon, 'la réponse révèle si le mot de passe est bon');
  assert.strictEqual(bon.data.otp, true, 'le navigateur passe à l’étape du code');
});

test('avec un code : mauvais mot de passe ou mauvais code, même réponse', async () => {
  const mauvaisMdp = await login({ password: 'mauvais-mot-de-passe', otp: secours[0] });
  const mauvaisCode = await login({ password: app.password, otp: '000000' });
  assert.strictEqual(mauvaisMdp.status, 401);
  assert.deepStrictEqual(mauvaisMdp, mauvaisCode, 'les deux erreurs se distinguent');
});

test('bon mot de passe + bon code (de secours) : connexion acceptée (non-régression)', async () => {
  const r = await login({ password: app.password, otp: secours[1] });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
});

test('le code de secours essayé avec un mauvais mot de passe n’est pas consommé', async () => {
  const r = await login({ password: app.password, otp: secours[0] });
  assert.strictEqual(r.status, 200, 'code de secours perdu après un essai avec un mauvais mot de passe : ' + JSON.stringify(r));
});

test('les étapes sans code ne comptent pas comme des échecs (pas de blocage en se trompant de champ)', async () => {
  for (let i = 0; i < 8; i++) await login({ password: 'mauvais' });
  const r = await login({ password: app.password, otp: secours[2] });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
});

test('les vrais échecs (avec code) restent bloqués au 6e (non-régression du blocage)', async () => {
  await app.restart(null, { relogin: false });   // avec la 2FA, le banc ne sait pas se reconnecter seul
  const st = [];
  for (let i = 0; i < 6; i++) st.push((await login({ password: 'mauvais', otp: '123456' })).status);
  assert.deepStrictEqual(st, [401, 401, 401, 401, 401, 429]);
});
