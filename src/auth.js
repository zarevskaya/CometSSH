'use strict';
// Compte administrateur, code d'installation et double authentification (TOTP, RFC 6238).
const crypto = require('crypto');
const { sha, sameSecret } = require('./util');
const { APP_PASSWORD, MASTER_KEY } = require('./config');
const { db, save, unseal } = require('./store');

/* ---------- Mots de passe (scrypt) ---------- */
/* Réglages scrypt (F4 de l'audit) : N=2^15, r=8, p=3, équivalent recommandé par l'OWASP à N=2^17, p=1, avec 4 fois moins de
   mémoire (32 Mo : le conteneur est limité à 512 Mo). Les comptes hachés avant (p=1, sans « kdf ») restent lisibles et sont
   convertis à la connexion suivante (upgradeHash). Seuls ces deux réglages sont acceptés : un db.json modifié ne peut pas
   imposer un calcul démesuré. */
const KDF = { N: 1 << 15, r: 8, p: 3 }, KDF_OLD = { N: 1 << 15, r: 8, p: 1 };
const sameKdf = (a, b) => !!a && a.N === b.N && a.r === b.r && a.p === b.p;
const kdfOf = a => (sameKdf(a?.kdf, KDF) ? KDF : KDF_OLD);
/* scrypt tourne sur les 4 « ouvriers » de Node, partagés avec la lecture des fichiers et la résolution des noms. Une avalanche
   d'essais de connexion (de nombreuses adresses) les occuperait tous et figerait CometSSH (faille #2 de l'audit) :
   au plus 2 calculs à la fois, au plus 16 en attente ; au-delà, une vérification est refusée tout de suite (BUSY).
   Créer ou changer un mot de passe attend son tour mais n'est jamais refusé. */
const ACTIVE_MAX = 2, WAITING_MAX = 16;
let active = 0;
const waiting = [];
const BUSY = Object.assign(new Error('Trop de connexions en cours : réessayez dans quelques secondes'), { busy: true });
function turn(mayRefuse) {
  if (active < ACTIVE_MAX) { active++; return Promise.resolve(); }
  if (mayRefuse && waiting.length >= WAITING_MAX) return Promise.reject(BUSY);
  return new Promise(ok => waiting.push(ok));
}
function release() { const next = waiting.shift(); if (next) next(); else active--; }
async function scrypt(pw, salt, mayRefuse = true, kdf = KDF) {
  await turn(mayRefuse);
  try { return await new Promise((ok, ko) => crypto.scrypt(pw, salt, 32, { ...kdf, maxmem: 64 * 1024 * 1024 }, (e, k) => e ? ko(e) : ok(k))); }
  finally { release(); }
}
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return { salt: salt.toString('base64'), hash: (await scrypt(pw, salt, false)).toString('base64'), kdf: { ...KDF } };
}
// Après une connexion réussie : un compte haché avec les anciens réglages est haché de nouveau (le mot de passe est connu).
async function upgradeHash(pw) {
  const a = db.admin;
  if (!a || sameKdf(a.kdf, KDF)) return;
  Object.assign(a, await hashPassword(String(pw)));
  save();
}
async function checkAdmin(user, pw) {
  const a = db.admin;
  const key = await scrypt(String(pw), Buffer.from(a.salt, 'base64'), true, kdfOf(a));   // calculé même si l'identifiant est faux
  const userOk = sameSecret(String(user).toLowerCase(), a.user.toLowerCase());
  return crypto.timingSafeEqual(key, Buffer.from(a.hash, 'base64')) && userOk;
}
// Mot de passe de connexion : celui du compte, ou APP_PASSWORD (ancien mode) s'il n'y a pas encore de compte.
async function checkPassword(pw, user = db.admin?.user) {
  if (db.admin) return checkAdmin(user, pw);
  return !!APP_PASSWORD && sameSecret(pw, APP_PASSWORD);
}

/* ---------- Première installation ----------
   Tant qu'aucun compte n'existe, un code affiché dans les journaux du serveur protège l'installation. */
const SETUP_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 32 caractères sans O/0/I/1 : tirage uniforme (60 bits)
let setupCode = null;
if (!db.admin && !APP_PASSWORD) {
  const raw = Array.from({ length: 12 }, () => SETUP_CHARS[crypto.randomInt(SETUP_CHARS.length)]).join('');
  setupCode = raw.match(/.{4}/g).join('-');
  console.log(`\n  Première installation : ouvrez CometSSH dans votre navigateur.\n  Code d'installation : ${setupCode}\n`);
}
const setup = {
  pending: () => !!setupCode,
  check: code => sameSecret(String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), setupCode.replace(/-/g, '')),
  done: () => { setupCode = null; },
};

/* ---------- TOTP et codes de secours ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buf) {
  let bits = '', out = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function unbase32(str) {
  let bits = '';
  for (const c of str) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
}
function hotp(secret, counter) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', unbase32(secret)).update(msg).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
// Renvoie le pas de temps accepté (±30 s de tolérance), ou null. « after » empêche de rejouer un code déjà utilisé.
function totpStep(secret, code, after = -1) {
  if (!/^\d{6}$/.test(code)) return null;
  const now = Math.floor(Date.now() / 30000);
  for (const step of [now - 1, now, now + 1])
    if (step > after && crypto.timingSafeEqual(Buffer.from(hotp(secret, step)), Buffer.from(code))) return step;
  return null;
}
const newTotpSecret = () => base32(crypto.randomBytes(20));
const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// Génère 10 codes de secours ; seuls leurs hachages sont gardés.
/* Codes de secours (F4 de l'audit) : 80 bits (XXXX-XXXX-XXXX-XXXX), gardés sous forme d'empreinte avec une clé tirée de
   MASTER_KEY (« v2: ») : sans elle, un db.json volé ne permet pas de les retrouver. Les anciens codes (8 caractères,
   SHA-256 simple) déjà distribués restent valables jusqu'à leur usage ou au prochain renouvellement. */
const RECOVERY_KEY = crypto.createHmac('sha256', MASTER_KEY).update('cometssh : codes de secours').digest();
const recoveryHash = c => 'v2:' + crypto.createHmac('sha256', RECOVERY_KEY).update(c).digest('hex');
function issueRecoveryCodes() {
  const codes = Array.from({ length: 10 }, () => base32(crypto.randomBytes(10)).slice(0, 16).match(/.{4}/g).join('-'));
  db.admin.recovery = codes.map(c => recoveryHash(normCode(c)));
  return codes;
}
// Vérifie un code TOTP ou un code de secours (consommé). Ne sauvegarde pas : à l'appelant de le faire.
function checkSecondFactor(code) {
  const a = db.admin, raw = String(code || '').replace(/\s/g, '');
  const step = totpStep(unseal(a.totp).secret, raw, a.totpLast ?? -1);
  if (step !== null) { a.totpLast = step; return 'totp'; }
  const n = normCode(raw);
  const h = n.length === 16 ? recoveryHash(n) : n.length === 8 ? sha(n).toString('hex') : null;   // nouveau ou ancien code
  const i = h ? (a.recovery || []).findIndex(x => typeof x === 'string' && sameSecret(x, h)) : -1;
  if (i >= 0) { a.recovery.splice(i, 1); return 'recovery'; }
  return null;
}

module.exports = { scrypt, upgradeHash, hashPassword, checkAdmin, checkPassword, setup, totpStep, newTotpSecret, issueRecoveryCodes, checkSecondFactor };
