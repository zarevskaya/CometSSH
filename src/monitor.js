'use strict';
/* Surveillance en tâche de fond : toutes les 5 minutes, même quand personne n'est connecté à CometSSH, chaque serveur
   est contacté par SSH (une connexion ouverte puis refermée, en lecture seule, comme le tableau de bord).
   Trois évènements peuvent déclencher une notification (src/notify.js) :
     down     : serveur injoignable deux fois de suite (une coupure passagère ne prévient pas), puis de nouveau joignable
     security : constat en alerte de l'analyse de sécurité (connexion réussie après des échecs, force brute sans fail2ban,
                empreinte du serveur changée). Un constat déjà signalé, ou marqué « Résolu », ne prévient qu'une fois ;
                il revient selon les mêmes règles que dans le tableau de bord (s'il se reproduit, double, ou dure)
     disk     : disque principal rempli à 90 % ou plus ; réarmé quand il redescend sous 85 %
     updates  : mises à jour de sécurité en attente, ou redémarrage nécessaire (lues au plus une fois par heure) ;
                un seul message par serveur, réarmé une fois les mises à jour installées (ou le serveur redémarré)
   La surveillance ne tourne que si les notifications sont actives : sans elles, rien n'est contacté.
   L'état utile entre deux redémarrages (serveur en panne, constats signalés, disque plein) est gardé dans db.monitor. */
const { Client, connect, hasCredential } = require('./ssh');
const { db, save, unsealHost, record, findHost, onHostChange } = require('./store');
const stats = require('./stats');
const notify = require('./notify');

const INTERVAL = 5 * 60e3, FIRST = 60e3, PARALLEL = 3, DOWN_AFTER = 2;
const DISK_HIGH = 0.9, DISK_OK = 0.85;

const live = new Map();          // hostId → { at, state: 'ok'|'down'|'error'|'nocred'|'nofp', error, disk, fails }
let lastRun = null, running = false, timer = null;

const store = () => (db.monitor && typeof db.monitor === 'object' ? db.monitor : (db.monitor = { hosts: Object.create(null) }));   // sans prototype (F1)
const kept = id => (store().hosts[id] ||= { down: false, since: null, sec: {}, disk: false });

// Une connexion, deux lectures (métriques, sécurité), puis fermeture. Renvoie { metrics, security } ou lève une erreur.
function probe(host, secret) {
  return new Promise((resolve, reject) => {
    const ssh = new Client();
    let badFp = false, done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(t); ssh.end(); fn(v); };
    const t = setTimeout(() => finish(reject, new Error('délai dépassé')), 60000);
    ssh.on('ready', () => stats.inspect(ssh, host).then(r => finish(resolve, r), e => finish(reject, e)));
    ssh.on('error', e => finish(reject, badFp ? Object.assign(new Error('l’empreinte du serveur a changé'), { fingerprint: true }) : e));
    ssh.on('close', () => finish(reject, new Error('connexion fermée par le serveur')));
    connect(ssh, host, secret, fp => {
      badFp = host.fp !== fp;
      if (badFp) record('empreinte changée', host.name);
      return !badFp;
    }).catch(e => finish(reject, e));
  });
}

// Erreur de connexion en clair, pour la notification.
function why(e) {
  const m = e.message || '';
  if (/ECONNREFUSED/.test(m)) return 'connexion refusée : SSH ne répond pas sur ce port';
  if (/EHOSTUNREACH|ENETUNREACH/.test(m)) return 'machine introuvable sur le réseau (éteinte ?)';
  if (/ETIMEDOUT|délai dépassé|Timed out/i.test(m)) return 'pas de réponse (machine éteinte ou réseau coupé ?)';
  if (/ENOTFOUND|EAI_AGAIN|Adresse introuvable/.test(m)) return 'adresse introuvable';
  if (/authentication methods failed/i.test(m)) return 'identifiants refusés par le serveur';
  if (/ECONNRESET|connexion fermée/i.test(m)) return 'connexion coupée par le serveur';
  return m;
}
const ago = ms => { const m = Math.round(ms / 60e3); return m < 1 ? 'moins d’une minute' : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${Math.round(m / 1440)} j`; };
const pct = d => Math.round(d.used / d.total * 100);

async function check(host) {
  const k = kept(host.id), now = Date.now();
  let secret;
  try { secret = unsealHost(host); } catch { secret = {}; }
  if (!hasCredential(secret)) return live.set(host.id, { at: now, state: 'nocred' });
  // Empreinte jamais confirmée : pas de connexion automatique, les identifiants enregistrés ne partent pas.
  if (!host.fp) return live.set(host.id, { at: now, state: 'nofp' });
  const prev = live.get(host.id) || { fails: 0 };
  let r;
  try { r = await probe(host, secret); }
  catch (e) {
    const fails = (prev.fails || 0) + 1, firstFail = prev.firstFail || now, error = why(e);
    live.set(host.id, { at: now, state: fails >= DOWN_AFTER || k.down ? 'down' : 'error', error, fails, firstFail, disk: prev.disk });
    if (e.fingerprint && !k.sec.fingerprint) {
      k.sec.fingerprint = { at: now, level: 'alert' }; save();
      await notify.alert('security', { title: `${host.name} : empreinte du serveur changée`, priority: 8,
        message: `La clé présentée par ${host.address} ne correspond plus à celle enregistrée : CometSSH refuse de s’y connecter. Si vous n’avez pas réinstallé ce serveur, quelqu’un se fait peut-être passer pour lui. Sinon, ouvrez « Modifier », puis « Vérifier l’empreinte », et comparez-la sur le serveur lui-même avant de l’accepter.` });
    }
    if (fails >= DOWN_AFTER && !k.down) {
      k.down = true; k.since = firstFail; save();
      await notify.alert('down', { title: `${host.name} est injoignable`, priority: 8,
        message: `CometSSH n’arrive plus à joindre ${host.address} : ${error}. Vous serez prévenu quand il répondra de nouveau.` });
    }
    return;
  }
  // Joignable
  if (k.sec.fingerprint) { delete k.sec.fingerprint; save(); }
  if (k.down) {
    const since = k.since; k.down = false; k.since = null; save();
    await notify.alert('down', { title: `${host.name} est de nouveau joignable`, priority: 4,
      message: `${host.address} répond de nouveau${since ? `, après ${ago(now - since)} d’interruption` : ''}.` });
  }
  const disk = r.metrics.linux && r.metrics.disk ? r.metrics.disk : null;
  live.set(host.id, { at: now, state: 'ok', fails: 0, disk: disk ? pct(disk) : null });

  // Disque
  if (disk) {
    const ratio = disk.used / disk.total;
    if (ratio >= DISK_HIGH && !k.disk) {
      k.disk = true; save();
      await notify.alert('disk', { title: `${host.name} : disque presque plein (${pct(disk)} %)`, priority: 6,
        message: `Le disque ${disk.mount} de ${host.name} est rempli à ${pct(disk)} % (${gb(disk.total - disk.used)} libres sur ${gb(disk.total)}). Un disque plein peut arrêter des services ou corrompre des données.` });
    } else if (ratio < DISK_OK && k.disk) { k.disk = false; save(); }
  }

  // Sécurité : constats en alerte, ni marqués « Résolu » dans le tableau de bord, ni déjà signalés.
  const sec = r.security;
  const userAcks = db.acks?.[host.id] || {};
  const visible = stats.withAcks(sec, userAcks).data.findings.filter(f => !f.resolved);
  const { data, keep } = stats.withAcks({ ...sec, findings: visible }, Object.fromEntries(Object.entries(k.sec).filter(([key]) => key !== 'fingerprint')));
  const fresh = data.findings.filter(f => f.key && f.level === 'alert' && !f.resolved);
  const before = JSON.stringify(k.sec);
  k.sec = { ...keep, ...(k.sec.fingerprint && { fingerprint: k.sec.fingerprint }) };
  for (const f of fresh) k.sec[f.key] = { at: now, level: f.level, ...(f.n != null && { n: f.n }) };
  if (JSON.stringify(k.sec) !== before) save();
  const before2 = JSON.stringify([k.upd, k.reboot]);
  const upd = updateNotice(k, host, r.security.updates);
  if (JSON.stringify([k.upd, k.reboot]) !== before2) save();
  if (upd) await notify.alert('updates', upd);
  if (fresh.length) await notify.alert('security', { title: `${host.name} : alerte de sécurité`, priority: 8,
    message: fresh.map(f => '• ' + f.text).join('\n') + '\n\nDétails et commandes à lancer : tableau de bord de CometSSH.' });
}
// Mises à jour : message à envoyer (ou null), et mémoire de ce qui a déjà été signalé (k.upd, k.reboot).
function updateNotice(k, host, u) {
  if (!u) return null;
  const sec = u.security || 0, out = [];
  if (sec > 0 && !k.upd) { k.upd = true; out.push(`${sec} mise${sec > 1 ? 's' : ''} à jour de sécurité`); }
  else if (sec === 0) k.upd = false;
  if (u.reboot && !k.reboot) { k.reboot = true; out.push('redémarrage nécessaire'); }
  else if (!u.reboot) k.reboot = false;
  if (!out.length) return null;
  const lines = [];
  if (out[0].includes('sécurité')) lines.push(`${host.name} (${host.address}) a ${sec} mise${sec > 1 ? 's' : ''} à jour de sécurité en attente${u.total > sec ? `, sur ${u.total} en tout` : ''} : elles corrigent des failles connues, installez-les rapidement.`);
  if (out.includes('redémarrage nécessaire')) lines.push(`Un redémarrage est nécessaire pour terminer des mises à jour${u.rebootPkgs?.length ? ` (${u.rebootPkgs.slice(0, 3).join(', ')})` : ''}.`);
  lines.push('Commandes à lancer : tableau de bord de CometSSH, « Que faire ? ». CometSSH n’installe rien lui-même.');
  return { title: `${host.name} : ${out.join(' et ')}`, priority: 5, message: lines.join('\n') };
}
const gb = b => b >= 1e12 ? (b / 1e12).toFixed(1).replace('.', ',') + ' To' : Math.round(b / 1e9) + ' Go';

async function runOnce() {
  if (running) return;
  running = true;
  try {
    const list = db.hosts.filter(h => h.kind !== 'rdp' && h.kind !== 'vnc');
    // Serveurs supprimés : leur état est oublié.
    const ids = new Set(list.map(h => h.id));
    let pruned = false;
    for (const id of Object.keys(store().hosts)) if (!ids.has(id)) { delete store().hosts[id]; pruned = true; }
    for (const id of live.keys()) if (!ids.has(id)) live.delete(id);
    if (pruned) save();
    const queue = list.slice();
    await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
      for (let h; (h = queue.shift());) {
        if (!findHost(h.id)) continue;
        try { await check(h); } catch (e) { live.set(h.id, { at: Date.now(), state: 'error', error: e.message }); }
      }
    }));
    lastRun = Date.now();
  } finally { running = false; }
}

// Toutes les 5 minutes, seulement si les notifications sont actives.
function schedule(delay = INTERVAL) {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (notify.active()) await runOnce().catch(e => console.error('surveillance :', e.message));
    schedule();
  }, delay);
  timer.unref?.();
}
function start() { schedule(FIRST); }
// Notifications activées ou réglées : une première vérification sans attendre 5 minutes.
function kick() { if (notify.active()) schedule(5000); }

// Serveur modifié (adresse, identifiants) : on repart de zéro pour lui.
onHostChange(id => { live.delete(id); if (store().hosts[id]) { delete store().hosts[id]; save(); } });

function status() {
  return {
    active: notify.active(), interval: INTERVAL / 60e3, last: lastRun, running,
    hosts: db.hosts.filter(h => h.kind !== 'rdp' && h.kind !== 'vnc').map(h => {
      const l = live.get(h.id), k = store().hosts[h.id];
      return { id: h.id, name: h.name, state: l?.state || 'unknown', at: l?.at || null, error: l?.error || null,
        since: k?.down ? k.since : null, disk: l?.disk ?? null };
    }),
  };
}

module.exports = { start, kick, runOnce, status, INTERVAL, updateNotice };
