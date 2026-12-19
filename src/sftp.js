'use strict';
/* Connexions SFTP : une par session web et par machine, réutilisée, fermée après 5 min sans usage,
   à la fin de la session web, ou quand la machine est modifiée. */
const posix = require('path').posix;
const { Client, connect, NO_FP } = require('./ssh');
const { unsealHost, record, onHostChange } = require('./store');
const sessions = require('./sessions');

const pool = new Map();                       // `${sid}:${hostId}` → { ssh, ready, timer }
const IDLE = 5 * 60e3;

function sftpFor(sid, host) {
  const k = sid + ':' + host.id;
  let c = pool.get(k);
  if (!c) {
    const ssh = new Client();
    c = { ssh };
    const drop = () => { clearTimeout(c.timer); if (pool.get(k) === c) pool.delete(k); };
    c.ready = new Promise((resolve, reject) => {
      let badFp = false;
      const fail = e => { drop(); reject(badFp ? new Error('L’empreinte du serveur a changé : connexion refusée') : e); };
      ssh.on('ready', () => ssh.sftp((err, sftp) => { if (err) { fail(err); ssh.end(); } else resolve(sftp); }));
      ssh.on('error', fail);
      ssh.on('close', () => fail(new Error('Connexion SFTP fermée')));
      try {
        if (!host.fp) throw new Error(NO_FP);        // empreinte jamais confirmée : rien n'est envoyé
        connect(ssh, host, unsealHost(host), fp => {
          badFp = host.fp !== fp;
          if (badFp) record('empreinte changée', host.name);
          return !badFp;
        }, { keepaliveInterval: 15000 }).catch(fail);
      } catch (e) { fail(e); }
    });
    pool.set(k, c);
  }
  clearTimeout(c.timer);
  const s = sessions.get(sid), left = s ? sessions.sessionEnd(s) - Date.now() : 0;
  c.timer = setTimeout(() => c.ssh.end(), Math.max(0, Math.min(IDLE, left)));
  return c.ready;
}
const close = match => { for (const [k, c] of pool) if (match(k)) c.ssh.end(); };
const closeForHost = hostId => close(k => k.endsWith(':' + hostId));
const closeAll = () => close(() => true);
const closeForSession = sid => close(k => k.startsWith(sid + ':'));
sessions.onEnd(closeForSession);
onHostChange(closeForHost);

// Même connexion que le SFTP, pour lancer zip / tar / unzip sur la machine.
async function sshFor(sid, host) {
  await sftpFor(sid, host);
  const c = pool.get(sid + ':' + host.id);
  if (!c) throw new Error('Connexion SFTP fermée');
  return c.ssh;
}

// sftp.readdir(…, cb) → await call(sftp, 'readdir', …)
const call = (sftp, fn, ...args) => new Promise((ok, ko) => sftp[fn](...args, (e, v) => e ? ko(e) : ok(v)));
const kind = mode => ({ 0o040000: 'd', 0o120000: 'l' })[mode & 0o170000] || 'f';
const exists = (sftp, p) => call(sftp, 'lstat', p).then(() => true, () => false);
const ERRORS = { 2: 'Fichier ou dossier introuvable', 3: 'Permission refusée',
  4: 'Le serveur a refusé l’opération (dossier non vide ou nom déjà pris ?)' };
const errorMessage = e => ERRORS[e.code] || e.message;

async function list(sftp, dir) {
  const path = await call(sftp, 'realpath', dir || '.');
  const items = await call(sftp, 'readdir', path);
  const entries = await Promise.all(items.filter(f => f.filename !== '.' && f.filename !== '..')
    .map(async ({ filename, attrs }) => {
      const type = kind(attrs.mode);
      let target;
      if (type === 'l') try { target = kind((await call(sftp, 'stat', posix.join(path, filename))).mode); } catch {}
      return { name: filename, type, target, size: attrs.size, mtime: attrs.mtime, mode: attrs.mode & 0o7777 };
    }));
  return { path, entries };
}
/* Recherche par nom dans un dossier et ses sous-dossiers, par SFTP (rien à installer sur le serveur) : solution de repli
   de src/search.js quand « find » n'est pas utilisable sur la machine.
   Sans accents ni majuscules ; « * » et « ? » comme jokers (*.conf). Les liens ne sont pas suivis, /proc, /sys, /dev et /run
   sont ignorés, et la recherche s'arrête d'elle-même (dossiers lus, résultats, durée) : un serveur n'est jamais surchargé. */
const SKIP = ['/proc', '/sys', '/dev', '/run'];
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function nameTest(query) {
  const q = fold(query.trim());
  if (!/[*?]/.test(q)) return name => fold(name).includes(q);
  const re = new RegExp('^' + q.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
  return name => re.test(fold(name));
}
async function search(sftp, dir, query, { maxDirs = 4000, maxResults = 300, ms = 15000, maxDepth = 15, stop = () => false, skip: only } = {}) {
  const root = await call(sftp, 'realpath', dir || '.');
  if (kind((await call(sftp, 'stat', root)).mode) !== 'd') throw new Error('La recherche se lance depuis un dossier');   // dossier absent : « introuvable »
  const test = nameTest(query), started = Date.now(), results = [];
  const skip = only || SKIP.filter(x => !(root === x || root.startsWith(x + '/')));
  const queue = [[root, 0]];
  let dirs = 0, denied = 0, why = null;
  // Un lecteur sans dossier à lire attend que les autres en trouvent, au lieu de s'arrêter (sinon un seul travaille).
  let active = 0;
  const idle = () => new Promise(r => setTimeout(r, 5));
  const worker = async () => {
    while (!why) {
      if (!queue.length) { if (!active) break; await idle(); continue; }
      if (stop()) { why = 'stopped'; break; }
      if (dirs >= maxDirs) { why = 'dirs'; break; }
      if (Date.now() - started > ms) { why = 'time'; break; }
      const [path, depth] = queue.shift();
      dirs++; active++;
      let items;
      try { items = await call(sftp, 'readdir', path); } catch { denied++; continue; } finally { active--; }
      for (const { filename, attrs } of items) {
        if (filename === '.' || filename === '..') continue;
        const full = posix.join(path, filename), type = kind(attrs.mode);
        if (test(filename)) {
          results.push({ path: full, name: filename, dir: path, type, size: attrs.size, mtime: attrs.mtime, mode: attrs.mode & 0o7777 });
          if (results.length >= maxResults) { why = 'results'; break; }
        }
        if (type === 'd' && depth < maxDepth && !skip.includes(full)) queue.push([full, depth + 1]);
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);   // quatre lectures en parallèle sur la même connexion
  results.sort((a, b) => (a.type === 'd') - (b.type === 'd') || a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path, 'fr'));
  return { path: root, query, results, dirs, denied, truncated: why && why !== 'stopped' ? why : null, ms: Date.now() - started };
}

// « nom.zip », sinon « nom (2).zip », « nom (3).zip »…
async function freeName(sftp, dir, base, ext) {
  for (let i = 1; i < 100; i++) {
    const p = posix.join(dir, base + (i > 1 ? ` (${i})` : '') + ext);
    if (!await exists(sftp, p)) return p;
  }
  throw new Error('Impossible de trouver un nom libre');
}

module.exports = { sftpFor, sshFor, closeForHost, closeForSession, closeAll, call, kind, errorMessage, list, search, nameTest, fold, freeName };
