'use strict';
// Tableau de bord : état de CometSSH, évènements de sécurité du journal, métriques et analyse de chaque serveur.
const os = require('os');
const { db, save, recentLog, record, audit, findHost, LOG_MAX } = require('../store');
const sessions = require('../sessions');
const terminal = require('../terminal');
const stats = require('../stats');
const { onRefused, proxyStatus } = require('../net');

// Serveur refusé (SSH_ALLOW, adresse réservée) : noté dans le journal, pour le tableau de bord.
onRefused(target => record('serveur non autorisé', target));

// Évènements du journal qui comptent pour la sécurité, et leur famille.
const KINDS = {
  'échec de connexion': 'refused', 'code 2FA refusé': 'refused', 'code d’installation refusé': 'refused', 'mot de passe actuel refusé': 'refused',
  'adresse bloquée': 'blocked', 'serveur non autorisé': 'forbidden', 'empreinte changée': 'fingerprint', 'connexion': 'login',
};

module.exports = router => {
  router.get('/api/stats', ({ req, send }) => {
    const log = recentLog(LOG_MAX), since = Date.now() - 7 * 86400e3;
    const events = log.filter(l => KINDS[l.action] && Date.parse(l.at) >= since)
      .map(l => ({ at: l.at, kind: KINDS[l.action], action: l.action, host: l.host, ip: l.ip, public: stats.isPublic(l.ip) }));
    send(200, {
      bastion: {
        uptime: Math.round(process.uptime()), rss: process.memoryUsage().rss,
        load: os.loadavg(), cpus: os.cpus().length, memTotal: os.totalmem(), memFree: os.freemem(),
        sessions: sessions.count(), terminals: terminal.count(),
      },
      events, blocked: sessions.blocked(), proxy: proxyStatus(req),
      logFrom: log.at(-1)?.at || null, logFull: log.length >= LOG_MAX, logMax: LOG_MAX,
    });
  });

  router.get(/^\/api\/stats\/host\/([\w-]+)$/, async ({ send, sid, params: [id] }) => {
    const host = findHost(id);
    if (!host) return send(404, { error: 'Serveur introuvable' });
    if (host.kind === 'rdp' || host.kind === 'vnc') return send(400, { error: 'Statistiques réservées aux serveurs SSH' });
    try { send(200, await stats.metrics(sid, host)); } catch (e) { send(502, { error: e.message }); }
  });

  router.get(/^\/api\/stats\/host\/([\w-]+)\/security$/, async ({ send, q, sid, params: [id] }) => {
    const host = findHost(id);
    if (!host) return send(404, { error: 'Serveur introuvable' });
    if (host.kind === 'rdp' || host.kind === 'vnc') return send(400, { error: 'Analyse réservée aux serveurs SSH' });
    const force = q.get('force') === '1';
    try { send(200, acked(host.id, await stats.security(sid, host, force))); } catch (e) { send(502, { error: e.message }); }
  });

  // « Résolu » sur un constat (ou « Rétablir » avec undo) : retenu sur le serveur, donc sur tous vos appareils.
  router.post(/^\/api\/stats\/host\/([\w-]+)\/ack$/, ({ req, send, body, params: [id] }) => {
    const host = findHost(id), last = host && stats.lastSecurity(host.id);
    if (!host) return send(404, { error: 'Serveur introuvable' });
    if (host.kind === 'rdp' || host.kind === 'vnc') return send(400, { error: 'Analyse réservée aux serveurs SSH' });
    if (!last) return send(409, { error: 'Analysez de nouveau ce serveur, puis réessayez' });
    const key = typeof body.key === 'string' ? body.key.slice(0, 200) : '';
    const f = last.findings.find(x => x.key && x.key === key);
    if (!f) return send(409, { error: 'Ce constat a changé depuis : il a été mis à jour, réessayez' });
    const acks = ackStore();
    acks[host.id] ||= {};
    if (body.undo) delete acks[host.id][key];
    else acks[host.id][key] = { at: Date.now(), level: f.level, ...(f.n != null && { n: f.n }) };
    if (!Object.keys(acks[host.id]).length) delete acks[host.id];
    save();
    audit(req, body.undo ? 'alerte rétablie' : 'alerte marquée résolue', `${host.name} · ${f.text.slice(0, 120)}`);
    send(200, acked(host.id, last));
  });
};

// Marques « Résolu » par serveur. Celles devenues inutiles (constat disparu, revenu, serveur supprimé) sont oubliées.
const ackStore = () => (db.acks && typeof db.acks === 'object' ? db.acks : (db.acks = Object.create(null)));   // sans prototype (F1)
function acked(hostId, data) {
  const acks = ackStore();
  for (const id of Object.keys(acks)) if (!findHost(id)) delete acks[id];
  const { data: out, keep } = stats.withAcks(data, acks[hostId]);
  const before = JSON.stringify(acks[hostId] || {});
  if (Object.keys(keep).length) acks[hostId] = keep; else delete acks[hostId];
  if (JSON.stringify(acks[hostId] || {}) !== before) save();
  return out;
}
