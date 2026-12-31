'use strict';
// Connexions SSH : validation des machines, empreintes, connexion commune au terminal, au SFTP et au test.
const { Client } = require('ssh2');
const { sha, str } = require('./util');
const { resolveTarget } = require('./net');
const { cleanMac, cleanBroadcast } = require('./wol');
const appkey = require('./appkey');

const fingerprint = k => 'SHA256:' + sha(k).toString('base64').replace(/=+$/, '');
const FP = /^SHA256:[A-Za-z0-9+/]{43}$/;
// Type de la clé présentée (ex. ssh-ed25519) : indique quel fichier comparer sur le serveur.
const keyType = k => { try { return k.subarray(4, 4 + k.readUInt32BE(0)).toString('latin1'); } catch { return ''; } };

/* Empreintes : CometSSH n'envoie les identifiants ENREGISTRÉS d'un serveur qu'à la clé confirmée pour lui (host.fp).
   Aucune empreinte n'est retenue toute seule : seulement celle qu'un utilisateur a vue (test de connexion, « Vérifier
   l'empreinte ») puis enregistrée ou acceptée. Le serveur garde la trace des empreintes vues par chaque session web
   pendant 15 minutes : une empreinte envoyée par le navigateur n'est retenue que si CometSSH l'a lui-même observée. */
const NO_FP = 'Empreinte du serveur pas encore confirmée : par sécurité, CometSSH n’envoie pas les identifiants enregistrés. Ouvrez « Modifier », puis « Vérifier l’empreinte ».';
const SEEN_FOR = 15 * 60e3, seen = new Map();          // session|adresse|port|empreinte → instant
const seenKey = (sid, h, fp) => `${sid}|${String(h.address).toLowerCase()}|${h.port}|${fp}`;
function noteSeen(sid, h, fp) {
  if (!sid || !FP.test(fp || '')) return;
  const now = Date.now();
  for (const [k, t] of seen) if (now - t > SEEN_FOR) seen.delete(k);
  if (seen.size > 5000) seen.clear();
  seen.set(seenKey(sid, h, fp), now);
}
const wasSeen = (sid, h, fp) => !!sid && FP.test(fp || '') && Date.now() - (seen.get(seenKey(sid, h, fp)) || 0) <= SEEN_FOR;

// Empreinte présentée par un serveur, SANS s'authentifier : la connexion s'arrête à la vérification de la clé, aucun
// identifiant n'est envoyé. Renvoie { ok, fp, type } ou { ok: false, error }.
function probeFingerprint(h) {
  return new Promise(resolve => {
    const ssh = new Client();
    let fp = null, type = '', finished = false;
    const finish = r => { if (finished) return; finished = true; clearTimeout(timer); ssh.end(); resolve(r); };
    const timer = setTimeout(() => finish({ ok: false, error: 'Délai dépassé' }), 15000);
    const got = () => finish(fp ? { ok: true, fp, type } : null);
    ssh.on('error', e => fp ? got() : finish({ ok: false, error: e.message }));
    ssh.on('close', () => fp ? got() : finish({ ok: false, error: 'Connexion fermée par le serveur' }));
    resolveTarget(h.address).then(ip => ssh.connect({
      host: ip, port: h.port, username: h.username, readyTimeout: 15000,
      hostVerifier: k => { fp = fingerprint(k); type = keyType(k); setImmediate(got); return false; },   // refusée : on s'arrête là
    })).catch(e => finish({ ok: false, error: e.message }));
  });
}

// Champs visibles d'une machine : null si invalides.
function hostFields(b) {
  const name = str(b.name, 100), address = str(b.address, 255), username = str(b.username, 100);
  const group = str(b.group ?? '', 100), port = Number(b.port || 22);
  const mac = cleanMac(b.mac), wolBroadcast = cleanBroadcast(b.wolBroadcast);
  if (!name || !address || !username || group === null || mac === null || wolBroadcast === null) return null;
  if (!/^[\w.:%\-\[\]]+$/.test(address) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { name, address, port, username, group, ...(mac && { mac }), ...(wolBroadcast && { wolBroadcast }) };
}
// Identifiants fournis (les champs vides sont ignorés). appKey: true = se connecter avec la clé de CometSSH.
function secretFields(b) {
  const s = {};
  if (b.appKey === true) s.appKey = true;
  for (const k of ['password', 'key', 'passphrase', 'sudoPassword', 'rdpPassword', 'vncPassword']) {
    if (b[k] == null || b[k] === '') continue;
    if (typeof b[k] !== 'string' || b[k].length > 16384) throw new Error('identifiant invalide');
    s[k] = b[k];
  }
  return s;
}
const hasCredential = s => !!(s.password || s.key || s.appKey);
/* Identifiants enregistrés (base) + ceux du formulaire (body). Choisir la clé CometSSH remplace le reste ;
   saisir un mot de passe ou une clé la quitte. sudoPassword est conservé indépendamment. */
function mergeSecret(base, body) {
  const add = secretFields(body);
  const sudo = add.sudoPassword !== undefined ? add.sudoPassword : base.sudoPassword;
  if (add.appKey) {
    const s = { appKey: true };
    if (sudo && !body.clearSudoPassword) s.sudoPassword = sudo;
    return s;
  }
  const s = { ...base, ...add };
  if (add.password || add.key) delete s.appKey;
  if (body.clearPassword) delete s.password;
  if (body.clearKey) { delete s.key; delete s.passphrase; }
  if (body.clearSudoPassword) delete s.sudoPassword;
  if (body.clearRdpPassword) delete s.rdpPassword;
  if (body.clearVncPassword) delete s.vncPassword;
  return s;
}

/* Lance la connexion d'un client ssh2 vers une machine : adresse vérifiée (SSH_ALLOW), puis authentification.
   verify(empreinte) décide d'accepter la clé du serveur. Les erreurs arrivent par l'événement 'error' du client,
   ou par la promesse renvoyée si l'adresse est refusée. */
async function connect(ssh, host, secret, verify, extra = {}) {
  // keyboard-interactive : certains serveurs demandent le mot de passe ainsi plutôt qu'en « password ».
  ssh.on('keyboard-interactive', (_n, _i, _l, prompts, done) => done(prompts.map(() => secret.password || '')));
  // Machine restaurée sans ses identifiants : message clair plutôt qu'un échec d'authentification obscur.
  if (!hasCredential(secret)) throw new Error('Aucun mot de passe ni clé enregistré pour ce serveur : complétez-le avec « Modifier »');
  const privateKey = secret.appKey ? appkey.privateKey() : secret.key;
  if (secret.appKey && !privateKey) throw new Error('La clé CometSSH n’existe pas encore : ouvrez « Modifier » pour la créer et l’installer');
  const ip = await resolveTarget(host.address);
  ssh.connect({
    host: ip, port: host.port, username: host.username,
    password: secret.password || undefined, privateKey: privateKey || undefined,
    passphrase: (!secret.appKey && secret.passphrase) || undefined, tryKeyboard: true, readyTimeout: 15000,
    hostVerifier: k => verify(fingerprint(k)),
    ...extra,
  });
}

// Ouvre une connexion SSH, s'authentifie puis referme. Renvoie { ok, fp, error }.
function testConnection(h, secret, expected) {
  return new Promise(resolve => {
    const ssh = new Client();
    let fp = null, finished = false;
    const finish = r => {
      if (finished) return; finished = true;
      clearTimeout(timer); ssh.end(); resolve({ fp, ...r });
    };
    const timer = setTimeout(() => finish({ ok: false, error: 'Délai dépassé' }), 20000);
    ssh.on('ready', () => finish({ ok: true }));
    ssh.on('error', e => finish({ ok: false, error: expected && fp && fp !== expected
      ? 'L’empreinte présentée diffère de celle enregistrée' : e.message }));
    ssh.on('close', () => finish({ ok: false, error: 'Connexion fermée par le serveur' }));
    connect(ssh, h, secret, f => { fp = f; return !expected || f === expected; })
      .catch(e => finish({ ok: false, error: e.message }));
  });
}

/* Ouvre une connexion, lance UNE commande, referme. Renvoie { ok, fp, code, stderr, error }.
   Sert à installer la clé CometSSH avec le mot de passe du serveur (qui n'est pas enregistré). */
function execOnce(h, secret, expected, command) {
  return new Promise(resolve => {
    const ssh = new Client();
    let fp = null, finished = false;
    const finish = r => {
      if (finished) return; finished = true;
      clearTimeout(timer); ssh.end(); resolve({ fp, ...r });
    };
    const timer = setTimeout(() => finish({ ok: false, error: 'Délai dépassé' }), 30000);
    ssh.on('ready', () => ssh.exec(command, (err, stream) => {
      if (err) return finish({ ok: false, error: err.message });
      let stderr = '';
      stream.on('data', () => {}).stderr.on('data', d => { stderr = (stderr + d).slice(-500); });
      stream.on('close', code => finish({ ok: true, code, stderr: stderr.trim() }));
    }));
    ssh.on('error', e => finish({ ok: false, error: expected && fp && fp !== expected
      ? 'L’empreinte présentée diffère de celle enregistrée' : e.message }));
    ssh.on('close', () => finish({ ok: false, error: 'Connexion fermée par le serveur' }));
    connect(ssh, h, secret, f => { fp = f; return !expected || f === expected; })
      .catch(e => finish({ ok: false, error: e.message }));
  });
}

// Même cible (adresse, port, utilisateur) : les identifiants enregistrés ne servent qu'à elle.
const sameTarget = (a, b) => !!a && !!b && a.address.toLowerCase() === b.address.toLowerCase() && a.port === b.port && a.username === b.username;

module.exports = { Client, FP, NO_FP, noteSeen, wasSeen, probeFingerprint, hostFields, secretFields, hasCredential, mergeSecret, connect, testConnection, execOnce, sameTarget };
