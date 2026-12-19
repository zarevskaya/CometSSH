'use strict';
/* Sauvegarde automatique : coupée par défaut. L'utilisateur choisit quand (src/planning.js), combien de fichiers garder,
   et une phrase de passe. Chaque fichier est une sauvegarde complète (serveurs avec identifiants, réglages, notifications),
   entièrement chiffrée avec cette phrase : restaurable sur n'importe quelle installation, même sans le .env d'origine.
   La phrase est gardée dans db.json, chiffrée par la MASTER_KEY (comme les identifiants des serveurs), jamais renvoyée.
   Fichiers : data/sauvegardes/cometssh-auto-AAAA-MM-JJ-HHMM.json (heure locale choisie). Seuls ces fichiers-là sont
   comptés et supprimés quand il y en a trop : un fichier posé là par l'utilisateur n'est jamais touché.
   Rien n'a changé depuis la dernière sauvegarde : pas de nouveau fichier (inutile d'en garder 7 identiques). */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { DATA, db, save, seal, unseal, record } = require('./store');
const planning = require('./planning');
const notify = require('./notify');

const DIR = path.join(DATA, 'sauvegardes');
const NAME_RE = /^cometssh-auto-\d{4}-\d{2}-\d{2}-\d{4}(-\d+)?\.json$/;
const TICK = 60e3;

const cfg = () => db.autoBackup || null;
const state = () => (db.autoBackupState ||= {});
const enabled = () => !!cfg()?.enabled;

function files() {
  let names;
  try { names = fs.readdirSync(DIR); } catch { return []; }
  return names.filter(n => NAME_RE.test(n)).map(n => {
    try { const st = fs.statSync(path.join(DIR, n)); return st.isFile() ? { name: n, size: st.size, at: st.mtimeMs } : null; } catch { return null; }
  }).filter(Boolean).sort((a, b) => b.at - a.at || b.name.localeCompare(a.name, 'en', { numeric: true }));   // la plus récente d'abord (date réelle du fichier)
}
// Chemin d'un fichier de sauvegarde automatique, ou null si le nom n'en est pas un (pas de ../ ni d'autre fichier).
const fileFor = name => typeof name === 'string' && NAME_RE.test(name) && files().some(f => f.name === name) ? path.join(DIR, name) : null;

function view() {
  const c = cfg(), st = state();
  return {
    enabled: enabled(),
    ...(c && planning.check(c).value), hasPassphrase: !!c?.pass,
    last: st.at ? { at: st.at, ok: st.ok !== false, ...(st.error && { error: st.error }), ...(st.skipped && { skipped: true }), ...(st.file && { file: st.file }) } : null,
    next: enabled() ? planning.next(c, st) : null,
    running, files: files(), dir: 'data/sauvegardes',
  };
}

let running = false;
// Une sauvegarde : { ok, skipped?, file?, error? }. « slot » : jour prévu qu'elle couvre (planning).
async function run(slot = null, why = 'prévue') {
  if (running) return { ok: false, error: 'Une sauvegarde est déjà en cours' };
  const c = cfg();
  if (!c?.pass) return { ok: false, error: 'Sauvegarde automatique non configurée' };
  running = true;
  const st = state(), now = Date.now();
  try {
    const { build } = require('./routes/backup');            // chargé ici : backup.js charge lui-même des routes
    const pass = unseal(c.pass).p;
    const content = {};
    const out = await build({ chosen: db.hosts, settings: true, notifyView: require('./routes/notify').backupView(), withSecrets: true, sealAll: true, passphrase: pass }, content);
    // Empreinte du contenu, liée à la phrase (HMAC) : reconnaît un contenu inchangé sans rien révéler de lui.
    const hash = crypto.createHmac('sha256', pass).update(JSON.stringify(content)).digest('base64');
    const list = files();
    if (hash === st.hash && list.some(f => f.name === st.file)) {
      Object.assign(st, { at: now, ok: true, slot: slot ?? st.slot, skipped: true, error: undefined }); save();
      return { ok: true, skipped: true, file: st.file };
    }
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
    const p = planning.local(now, c.tz);
    let name = `cometssh-auto-${p.date}-${p.hm}.json`;
    for (let i = 2; fs.existsSync(path.join(DIR, name)); i++) name = `cometssh-auto-${p.date}-${p.hm}-${i}.json`;
    const tmp = path.join(DIR, '.' + name + '.tmp');
    fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
    fs.renameSync(tmp, path.join(DIR, name));
    // Trop de fichiers : les plus anciens partent (seulement les sauvegardes automatiques).
    for (const f of files().slice(c.keep)) { try { fs.unlinkSync(path.join(DIR, f.name)); } catch { /* déjà parti */ } }
    Object.assign(st, { at: now, ok: true, slot: slot ?? st.slot, hash, file: name, skipped: undefined, error: undefined }); save();
    record(`sauvegarde automatique (${why}) : ${name}`);
    return { ok: true, file: name };
  } catch (e) {
    const error = e.code === 'ENOSPC' ? 'disque plein' : e.code === 'EACCES' || e.code === 'EPERM' ? 'accès refusé au dossier data/sauvegardes'
      : e.code === 'ENOTDIR' || e.code === 'EEXIST' ? 'data/sauvegardes n’est pas un dossier' : (e.code || e.message || 'erreur inconnue');
    const first = st.ok !== false;
    Object.assign(st, { at: now, ok: false, error, skipped: undefined }); save();
    record(`sauvegarde automatique en échec : ${error}`);
    if (first) await notify.alert('backup', { title: 'Sauvegarde automatique en échec', priority: 6,
      message: `CometSSH n’a pas pu faire la sauvegarde automatique : ${error}. Nouvel essai dans une heure ; un seul message jusqu’à ce qu’elle réussisse de nouveau.` }).catch(() => {});
    return { ok: false, error };
  } finally { running = false; }
}

async function tick() {
  if (!enabled() || running) return;
  const slot = planning.due(cfg(), state());
  if (slot) await run(slot.slot);
}

// Réglages : { enabled, every, at, day, hours, keep, tz, passphrase? }. Renvoie { error } ou { value }.
function configure(body) {
  if (body.enabled === false) {
    if (db.autoBackup) db.autoBackup.enabled = false;
    save(); return { value: view() };
  }
  const v = planning.check(body);
  if (v.error) return v;
  const cur = cfg();
  const pass = typeof body.passphrase === 'string' && body.passphrase !== '' ? body.passphrase : null;
  const { PASS_MIN } = require('./routes/backup');
  if (pass !== null && pass.length < PASS_MIN) return { error: `Phrase de passe : ${PASS_MIN} caractères minimum`, field: 'passphrase' };
  if (pass === null && !cur?.pass) return { error: 'Choisissez une phrase de passe', field: 'passphrase' };
  const changedPass = pass !== null;
  db.autoBackup = { ...v.value, enabled: true, pass: changedPass ? seal({ p: pass }) : cur.pass };
  // Nouvelle phrase : la prochaine sauvegarde ne doit pas être prise pour « identique » à une ancienne.
  if (changedPass) delete state().hash;
  save();
  return { value: view(), first: !cur?.enabled || changedPass };
}

let timer = null;
function start() {
  if (timer) return;
  timer = setInterval(() => tick().catch(e => console.error('Sauvegarde automatique :', e.message)), TICK);
  timer.unref?.();
  setTimeout(() => tick().catch(() => {}), 15e3).unref?.();
}

module.exports = { start, run, tick, view, configure, fileFor, enabled, DIR };
