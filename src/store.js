'use strict';
/* ---------- Stockage ----------
   data/db.json  : compte, machines (identifiants chiffrés), réglages. Écrit rarement, de façon atomique.
   data/log.json : journal d'activité, à part, écrit par lots : une action ne réécrit pas les identifiants. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { fatal, validId } = require('./util');
const { MASTER_KEY } = require('./config');
const { clientIp } = require('./net');

const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(__dirname, '..', 'data');
const DB = path.join(DATA, 'db.json'), LOG = path.join(DATA, 'log.json');
const LOG_MAX = 2000;

try { fs.mkdirSync(DATA, { recursive: true }); fs.accessSync(DATA, fs.constants.W_OK); }
catch {
  const u = `${process.getuid()}:${process.getgid()}`;
  fatal(`Le dossier data/ n'est pas accessible en écriture pour l'uid ${u}. Sur l'hôte : chown -R ${u} data`);
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { fatal(`data/${path.basename(file)} est illisible (${e.message}). Restaurez une sauvegarde de data/, ou déplacez ce fichier pour repartir de zéro.`); }
}
const writeAtomic = (file, data) => { fs.writeFileSync(file + '.tmp', data, { mode: 0o600 }); fs.renameSync(file + '.tmp', file); };

const db = readJson(DB, { version: 0, salt: crypto.randomBytes(16).toString('hex'), hosts: [] });
let log = readJson(LOG, []);
const save = () => writeAtomic(DB, JSON.stringify(db));

/* Chiffrement des identifiants (AES-256-GCM, clé dérivée de MASTER_KEY). */
const KEY = crypto.scryptSync(MASTER_KEY, db.salt, 32);
function seal(obj) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}
function unseal(s) {
  const b = Buffer.from(s, 'base64');
  if (b.length < 28) throw new Error('données chiffrées invalides');
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]));
}

/* Identifiants d'un serveur (F5 de l'audit) : chiffrés avec l'identifiant du serveur comme données associées (AES-GCM).
   Recopiés sous un autre serveur dans db.json, ils ne se déchiffrent plus : le mot de passe de A ne part jamais vers B.
   Format « h1: ». Les identifiants enregistrés avant sont convertis par la migration 1 → 2 (copie db.json.v1.bak avant) ;
   ensuite, l'ancien format n'est plus accepté pour un serveur (on ne peut pas y glisser un vieux secret), et une version
   plus ancienne de CometSSH refuse de démarrer sur ces données au lieu de les lire de travers. */
const HOST = 'h1:', aadOf = id => Buffer.from('cometssh serveur:' + id);
function sealHost(id, obj) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  c.setAAD(aadOf(id));
  const data = Buffer.concat([c.update(JSON.stringify(obj)), c.final()]);
  return HOST + Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}
function unsealHost(h) {
  const s = String(h?.secret || '');
  if (!s.startsWith(HOST)) {
    if (db.version >= 2) throw new Error('identifiants de ce serveur illisibles');
    return unseal(s);
  }
  const b = Buffer.from(s.slice(HOST.length), 'base64');
  if (b.length < 28) throw new Error('identifiants de ce serveur illisibles');
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12), { authTagLength: 16 });
  d.setAAD(aadOf(h.id)); d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]));
}
/* Identifiants de serveurs : des UUID. Un identifiant piégé (« __proto__ »…, venu d'une sauvegarde restaurée avant le
   correctif F1) est remplacé. Les tables rangées par identifiant (alertes résolues, surveillance) n'ont pas de prototype :
   aucune clé ne peut y atteindre les objets du programme. */
let fixedIds = 0;
for (const h of db.hosts || []) if (!validId(h.id)) { h.id = crypto.randomUUID(); fixedIds++; }
const bare = o => Object.assign(Object.create(null), o && typeof o === 'object' && !Array.isArray(o) ? o : {});
if (db.acks) db.acks = bare(db.acks);
if (db.monitor?.hosts) db.monitor.hosts = bare(db.monitor.hosts);
if (fixedIds) { writeAtomic(DB, JSON.stringify(db)); console.log(`${fixedIds} identifiant(s) de serveur invalide(s) remplacé(s).`); }

/* Migrations : chaque entrée fait passer db.json à la version suivante. Pour changer le format des données,
   on AJOUTE une étape en fin de liste, sans jamais modifier les précédentes. */
const MIGRATIONS = [
  // 0 → 1 : le journal quitte db.json pour log.json ; les réglages ont leur objet.
  d => { if (Array.isArray(d.log)) { log = d.log.concat(log).slice(0, LOG_MAX); delete d.log; } d.settings ||= {}; },
  // 1 → 2 : identifiants des serveurs liés à leur serveur (F5 de l'audit, voir sealHost). Illisibles avant : laissés tels quels.
  d => {
    let n = 0;
    for (const h of d.hosts || []) {
      if (typeof h.secret !== 'string' || h.secret.startsWith(HOST)) continue;
      try { h.secret = sealHost(h.id, unseal(h.secret)); n++; } catch {}
    }
    delete d.hostSecretsBound;
    if (n) console.log(`Identifiants de ${n} serveur(s) liés à leur serveur (nouveau format). Copie d'avant : data/db.json.v1.bak`);
  },
];
db.version ??= 0;
if (db.version > MIGRATIONS.length) fatal(`data/db.json vient d'une version plus récente de CometSSH (format ${db.version}). Mettez CometSSH à jour.`);
if (db.version < MIGRATIONS.length) {
  if (fs.existsSync(DB)) fs.copyFileSync(DB, `${DB}.v${db.version}.bak`);   // filet de sécurité avant migration
  for (const step of MIGRATIONS.slice(db.version)) step(db);
  db.version = MIGRATIONS.length;
  writeAtomic(LOG, JSON.stringify(log));
}
save();

/* Journal : en mémoire, enregistré au plus une fois par seconde (et à l'arrêt). */
let logTimer = null;
function flushLog() {
  clearTimeout(logTimer); logTimer = null;
  try { writeAtomic(LOG, JSON.stringify(log)); } catch (e) { console.error('journal :', e.message); }
}
function record(action, host = '', ip = '') {
  log.unshift({ at: new Date().toISOString(), action, host, ip });
  if (log.length > LOG_MAX) log.length = LOG_MAX;
  logTimer ??= setTimeout(flushLog, 1000);
}
const audit = (req, action, host = '') => record(action, host, clientIp(req));
const recentLog = (n = 100) => log.slice(0, n);

// Machine telle que vue par l'interface : jamais le secret, seulement ce qu'il contient.
function publicHost(host) {
  const { secret, ...h } = host;
  let s = {};
  try { s = unsealHost(host); } catch {}
  return { ...h, hasPassword: !!s.password, hasKey: !!s.key, hasAppKey: !!s.appKey, hasSudoPassword: !!s.sudoPassword, hasRdpPassword: !!s.rdpPassword, hasVncPassword: !!s.vncPassword };
}
const findHost = id => db.hosts.find(h => h.id === id);
// Serveur modifié, supprimé ou remplacé par une restauration : les modules abonnés (SFTP, tableau de bord…)
// oublient ce qu'ils gardaient pour lui. Un nouveau module s'abonne ici au lieu d'être appelé partout.
const hostHooks = [];
const onHostChange = fn => hostHooks.push(fn);
const hostChanged = id => { for (const fn of hostHooks) fn(id); };

module.exports = { DATA, db, save, seal, unseal, sealHost, unsealHost, audit, record, flushLog, recentLog, publicHost, findHost, onHostChange, hostChanged, LOG_MAX };
