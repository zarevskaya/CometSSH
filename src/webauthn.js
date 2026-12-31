'use strict';
// Authentification par Passkeys (WebAuthn / FIDO2) pour le compte administrateur.
const crypto = require('crypto');
const net = require('net');
const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} = require('@simplewebauthn/server');
const config = require('./config');
const { isHttps } = require('./net');
const { db, save } = require('./store');
const { str } = require('./util');

const RP_NAME = 'CometSSH';
const CHALLENGE_TTL_MS = 120_000;
const MAX_CHALLENGES = 64;
const MAX_PASSKEYS = 16;

const regChallenges = new Map();  // sid -> { challenge, rpID, origin, expiresAt }
const authChallenges = new Map(); // id  -> { challenge, rpID, origin, expiresAt }

function sweep(map) {
  const now = Date.now();
  for (const [k, v] of map) if (v.expiresAt <= now) map.delete(k);
}

function rpContext(req) {
  if (config.DOMAIN) {
    const rpID = config.DOMAIN.replace(/:\d+$/, '').toLowerCase();
    return { rpID, origin: `https://${config.DOMAIN}`, valid: !net.isIP(rpID) };
  }
  const rawHost = String(req.headers.host || '').trim();
  const hostNoPort = rawHost.startsWith('[')
    ? rawHost.slice(1, rawHost.indexOf(']'))
    : rawHost.replace(/:\d+$/, '');
  const rpID = hostNoPort.toLowerCase();
  const proto = isHttps(req) ? 'https' : 'http';
  const isLocal = rpID === 'localhost';
  const valid = !!rpID && !net.isIP(rpID) && (proto === 'https' || isLocal);
  return { rpID, origin: `${proto}://${rawHost}`, valid };
}

const eligible = req => rpContext(req).valid;
const hasPasskeys = () => Array.isArray(db.admin?.passkeys) && db.admin.passkeys.length > 0;
const listPasskeys = () => (db.admin?.passkeys || []).map(p => ({
  id: p.id,
  name: p.name || 'Passkey',
  transports: p.transports || [],
  createdAt: p.createdAt || null,
  lastUsed: p.lastUsed || null,
}));

async function startRegistration(req, sid) {
  const a = db.admin;
  if (!a) throw new Error('Créez d’abord un compte administrateur');
  if ((a.passkeys || []).length >= MAX_PASSKEYS) throw new Error(`Limite de ${MAX_PASSKEYS} passkeys atteinte`);
  const ctx = rpContext(req);
  if (!ctx.valid) throw new Error('Les passkeys nécessitent un nom de domaine en HTTPS (DOMAIN) ou localhost');

  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: ctx.rpID,
    userName: a.user,
    userDisplayName: a.user,
    attestationType: 'none',
    excludeCredentials: (a.passkeys || []).map(p => ({
      id: p.id,
      ...(p.transports?.length ? { transports: p.transports } : {}),
    })),
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'preferred',
    },
  });

  sweep(regChallenges);
  if (regChallenges.size >= MAX_CHALLENGES) regChallenges.delete(regChallenges.keys().next().value);
  regChallenges.set(sid, { challenge: options.challenge, rpID: ctx.rpID, origin: ctx.origin, expiresAt: Date.now() + CHALLENGE_TTL_MS });
  return options;
}

async function finishRegistration(req, sid, response, rawName) {
  const a = db.admin;
  if (!a) throw new Error('Compte administrateur introuvable');
  sweep(regChallenges);
  const pending = regChallenges.get(sid);
  regChallenges.delete(sid);
  if (!pending) throw new Error('Délai dépassé : recommencez l’ajout de la passkey');

  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge: pending.challenge,
    expectedOrigin: pending.origin,
    expectedRPID: pending.rpID,
    requireUserVerification: false,
  });
  if (!verification.verified || !verification.registrationInfo) {
    throw new Error('Vérification de la passkey refusée');
  }

  const { credential } = verification.registrationInfo;
  a.passkeys = a.passkeys || [];
  if (a.passkeys.some(p => p.id === credential.id)) {
    throw new Error('Cette passkey est déjà enregistrée');
  }
  const name = str(rawName ?? '', 60) || 'Passkey';
  const entry = {
    id: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString('base64'),
    counter: credential.counter || 0,
    transports: Array.isArray(credential.transports) ? credential.transports : [],
    name,
    createdAt: new Date().toISOString(),
    lastUsed: null,
  };
  a.passkeys.push(entry);
  save();
  return { id: entry.id, name: entry.name, transports: entry.transports, createdAt: entry.createdAt, lastUsed: null };
}

function removePasskey(id) {
  const list = db.admin?.passkeys;
  if (!Array.isArray(list)) return null;
  const idx = list.findIndex(p => p.id === id);
  if (idx < 0) return null;
  const [removed] = list.splice(idx, 1);
  save();
  return removed;
}

async function startAuthentication(req) {
  const a = db.admin;
  if (!a?.passkeys?.length) throw new Error('Aucune passkey enregistrée');
  const ctx = rpContext(req);
  if (!ctx.valid) throw new Error('Les passkeys nécessitent un nom de domaine en HTTPS (DOMAIN) ou localhost');

  const options = await generateAuthenticationOptions({
    rpID: ctx.rpID,
    allowCredentials: a.passkeys.map(p => ({
      id: p.id,
      ...(p.transports?.length ? { transports: p.transports } : {}),
    })),
    userVerification: 'preferred',
  });

  sweep(authChallenges);
  if (authChallenges.size >= MAX_CHALLENGES) authChallenges.delete(authChallenges.keys().next().value);
  const challengeId = crypto.randomBytes(24).toString('base64url');
  authChallenges.set(challengeId, { challenge: options.challenge, rpID: ctx.rpID, origin: ctx.origin, expiresAt: Date.now() + CHALLENGE_TTL_MS });
  return { challengeId, options };
}

async function finishAuthentication(req, challengeId, response) {
  const a = db.admin;
  if (!a?.passkeys?.length) throw new Error('Aucune passkey enregistrée');
  sweep(authChallenges);
  const pending = authChallenges.get(challengeId);
  authChallenges.delete(challengeId);
  if (!pending) throw new Error('Délai dépassé : relancez la connexion par passkey');

  const pk = a.passkeys.find(p => p.id === response?.id);
  if (!pk) throw new Error('Passkey inconnue');

  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: pending.challenge,
    expectedOrigin: pending.origin,
    expectedRPID: pending.rpID,
    requireUserVerification: false,
    credential: {
      id: pk.id,
      publicKey: new Uint8Array(Buffer.from(pk.publicKey, 'base64')),
      counter: pk.counter || 0,
      transports: pk.transports || [],
    },
  });
  if (!verification.verified) throw new Error('Authentification par passkey refusée');

  pk.counter = verification.authenticationInfo.newCounter;
  pk.lastUsed = new Date().toISOString();
  save();
  return { id: pk.id, name: pk.name };
}

module.exports = {
  rpContext,
  eligible,
  hasPasskeys,
  listPasskeys,
  startRegistration,
  finishRegistration,
  removePasskey,
  startAuthentication,
  finishAuthentication,
};
