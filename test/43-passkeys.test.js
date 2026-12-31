'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Charge src/webauthn.js dans un DATA_DIR isolé
process.env.MASTER_KEY = process.env.MASTER_KEY || 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8';
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-pk-test-'));
process.env.DATA_DIR = tmpData;
const { db } = require('../src/store');
const webauthn = require('../src/webauthn');

// Encodage CBOR minimal suffisant pour une clé publique COSE EC2 (ES256) et un attestationObject "none".
function cborUint(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b;
}
const cborNeg = n => cborUint(1, -1 - n);
const cborBytes = buf => Buffer.concat([cborUint(2, buf.length), buf]);
const cborText = str => { const b = Buffer.from(str, 'utf8'); return Buffer.concat([cborUint(3, b.length), b]); };
function cborMap(entries) {
  return Buffer.concat([cborUint(5, entries.length), ...entries.flatMap(([k, v]) => [k, v])]);
}

function makeFakeAuthenticator(rpID, origin) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  const credId = crypto.randomBytes(32);
  const coseKey = cborMap([
    [cborUint(0, 1), cborUint(0, 2)],     // kty: EC2
    [cborUint(0, 3), cborNeg(-7)],        // alg: ES256 (-7)
    [cborNeg(-1), cborUint(0, 1)],        // crv: P-256
    [cborNeg(-2), cborBytes(x)],
    [cborNeg(-3), cborBytes(y)],
  ]);
  const rpIdHash = crypto.createHash('sha256').update(rpID).digest();
  let signCount = 0;

  return {
    credIdB64u: credId.toString('base64url'),
    attest(challenge) {
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin, crossOrigin: false }));
      const flags = Buffer.from([0x41]); // UP | AT
      const cnt = Buffer.alloc(4); cnt.writeUInt32BE(signCount, 0);
      const aaguid = Buffer.alloc(16, 0);
      const idLen = Buffer.alloc(2); idLen.writeUInt16BE(credId.length, 0);
      const authData = Buffer.concat([rpIdHash, flags, cnt, aaguid, idLen, credId, coseKey]);
      const attObj = cborMap([
        [cborText('fmt'), cborText('none')],
        [cborText('attStmt'), cborMap([])],
        [cborText('authData'), cborBytes(authData)],
      ]);
      return {
        id: credId.toString('base64url'),
        rawId: credId.toString('base64url'),
        type: 'public-key',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          attestationObject: attObj.toString('base64url'),
          transports: ['internal'],
        },
        clientExtensionResults: {},
      };
    },
    assertSign(challenge, overrideCount = null) {
      signCount = overrideCount !== null ? overrideCount : signCount + 1;
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }));
      const flags = Buffer.from([0x05]); // UP | UV
      const cnt = Buffer.alloc(4); cnt.writeUInt32BE(signCount, 0);
      const authData = Buffer.concat([rpIdHash, flags, cnt]);
      const clientHash = crypto.createHash('sha256').update(clientDataJSON).digest();
      const signature = crypto.sign('sha256', Buffer.concat([authData, clientHash]), privateKey);
      return {
        id: credId.toString('base64url'),
        rawId: credId.toString('base64url'),
        type: 'public-key',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          authenticatorData: authData.toString('base64url'),
          signature: signature.toString('base64url'),
        },
        clientExtensionResults: {},
      };
    },
  };
}

test('Passkeys : éligibilité RP ID (localhost/HTTPS acceptés, IP brute refusée)', () => {
  assert.equal(webauthn.eligible({ headers: { host: 'localhost:3077' }, socket: {} }), true);
  assert.equal(webauthn.eligible({ headers: { host: '192.168.1.20:3077' }, socket: {} }), false);
  assert.equal(webauthn.eligible({ headers: { host: 'ssh.exemple.fr' }, socket: { encrypted: true } }), true);
});

test('Passkeys : cycle complet enregistrement, authentification ES256, anti-rejeu et révocation', async () => {
  db.admin = { user: 'admin', hash: 'x', salt: 'y', passkeys: [] };
  const fakeReq = { headers: { host: 'localhost:3077' }, socket: {} };
  const auth = makeFakeAuthenticator('localhost', 'http://localhost:3077');

  // 1. Enregistrement
  const regOpts = await webauthn.startRegistration(fakeReq, 'sid-1');
  assert.ok(regOpts.challenge);
  const att = auth.attest(regOpts.challenge);
  const saved = await webauthn.finishRegistration(fakeReq, 'sid-1', att, 'MacBook Touch ID');
  assert.equal(saved.id, auth.credIdB64u);
  assert.equal(saved.name, 'MacBook Touch ID');
  assert.equal(webauthn.hasPasskeys(), true);
  assert.equal(webauthn.listPasskeys().length, 1);
  assert.equal(webauthn.listPasskeys()[0].publicKey, undefined);

  // 2. Authentification réussie (counter 0 -> 1)
  const { challengeId, options } = await webauthn.startAuthentication(fakeReq);
  const assertion = auth.assertSign(options.challenge);
  const ok = await webauthn.finishAuthentication(fakeReq, challengeId, assertion);
  assert.equal(ok.name, 'MacBook Touch ID');
  assert.equal(db.admin.passkeys[0].counter, 1);
  assert.ok(db.admin.passkeys[0].lastUsed);

  // 3. Réutilisation du même challengeId refusée
  await assert.rejects(() => webauthn.finishAuthentication(fakeReq, challengeId, assertion));

  // 4. Révocation
  const rem = webauthn.removePasskey(saved.id);
  assert.equal(rem.name, 'MacBook Touch ID');
  assert.equal(webauthn.hasPasskeys(), false);
});

test('Intégration Passkeys : routes protégées et statut public', async () => {
  const { cometssh } = require('./banc/cometssh');
  const app = await cometssh();
  try {
    const st = await app.api('/api/status');
    assert.equal(st.status, 200);
    assert.equal(st.data.passkeys, false);

    // /api/account/passkeys/start exige la confirmation du mot de passe
    const noPw = await app.api('/api/account/passkeys/start', 'POST', { current: 'mauvais-mot-de-passe' });
    assert.equal(noPw.status, 401);

    // /api/login/passkey/start échoue tant qu'aucune passkey n'est enregistrée
    const noPk = await app.api('/api/login/passkey/start', 'POST', {});
    assert.equal(noPk.status, 400);
  } finally {
    await app.stop();
  }
});
