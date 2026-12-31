'use strict';
// Serveurs : liste, ajout, modification, test de connexion, empreinte, groupes, suppression.
const crypto = require('crypto');
const { db, save, sealHost, unsealHost, audit, publicHost, findHost, hostChanged } = require('../store');
const { FP, NO_FP, hostFields, hasCredential, mergeSecret, testConnection, sameTarget, noteSeen, wasSeen, probeFingerprint } = require('../ssh');
const { confirmed } = require('../confirm');
const { OPEN_MODES } = require('./settings');
const { cleanLook, cleanGroups, groupName, sameGroup, canonicalGroup } = require('../look');
const { str } = require('../util');
const { resolveTarget } = require('../net');
const wol = require('../wol');

function rdpHostFields(b) {
  const name = str(b.name, 100), address = str(b.address, 255), group = str(b.group ?? '', 100);
  const username = str(b.username ?? '', 128), domain = str(b.domain ?? '', 128);
  const port = b.port == null || b.port === '' ? 3389 : Number(b.port);
  const mac = wol.cleanMac(b.mac), wolBroadcast = wol.cleanBroadcast(b.wolBroadcast);
  if (!name || !address || group === null || username === null || domain === null || mac === null || wolBroadcast === null) return null;
  if (!/^[\w.:%\-\[\]]+$/.test(address) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { name, address, port, username, domain, group, kind: 'rdp', ...(mac && { mac }), ...(wolBroadcast && { wolBroadcast }) };
}

function vncHostFields(b) {
  const name = str(b.name, 100), address = str(b.address, 255), group = str(b.group ?? '', 100);
  const username = str(b.username ?? '', 128);
  const port = b.port == null || b.port === '' ? 5900 : Number(b.port);
  const mac = wol.cleanMac(b.mac), wolBroadcast = wol.cleanBroadcast(b.wolBroadcast);
  if (!name || !address || group === null || username === null || mac === null || wolBroadcast === null) return null;
  if (!/^[\w.:%\-\[\]]+$/.test(address) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { name, address, port, username, group, kind: 'vnc', ...(mac && { mac }), ...(wolBroadcast && { wolBroadcast }) };
}

const { probeAllowed, TOO_MANY_PROBES } = require('../sessions');
const BAD_FIELDS = { error: 'Champs invalides : nom, adresse, utilisateur et port (1-65535) requis' };
const NO_SECRET = { error: 'Mot de passe ou clé privée requis' };
const MOVED = { error: 'Adresse, port ou utilisateur modifié : ressaisissez le mot de passe ou la clé' };
// Empreinte envoyée avec le formulaire : retenue seulement si CometSSH l'a lui-même vue pour cette cible, dans cette session.
const fpOf = (sid, target, body) => FP.test(body.fp) && wasSeen(sid, target, body.fp) ? body.fp : undefined;
const ONE = /^\/api\/hosts\/([\w-]+)$/;

module.exports = router => {
  router.get('/api/hosts', ({ send }) => send(200, db.hosts.map(publicHost)));

  router.post('/api/test', async ({ req, send, body, sid }) => {
    const fields = hostFields(body);
    if (!fields) return send(400, BAD_FIELDS);
    if (!probeAllowed(sid)) return send(429, TOO_MANY_PROBES);
    const stored = findHost(body.id);
    // Les identifiants enregistrés ne partent jamais vers une autre adresse que la leur.
    const same = sameTarget(stored, fields);
    // … ni vers un serveur dont l'empreinte n'a jamais été confirmée : on montre seulement celle qu'il présente.
    if (same && !stored.fp) {
      const p = await probeFingerprint(fields);
      if (!p.ok) return send(200, { ok: false, error: p.error });
      noteSeen(sid, fields, p.fp);
      return send(200, { ok: false, unconfirmed: true, fp: p.fp, type: p.type, error: NO_FP });
    }
    let old = {};
    if (same) { try { old = unsealHost(stored); } catch {} }   // illisibles (F5) : comme s'il n'y en avait pas
    const secret = mergeSecret(old, { ...body, clearPassword: false, clearKey: false });
    if (!hasCredential(secret)) return send(400, same || !stored ? NO_SECRET : MOVED);
    const expected = same ? stored.fp : undefined;
    const r = await testConnection(fields, secret, expected);
    if (r.ok) noteSeen(sid, fields, r.fp);
    audit(req, r.ok ? 'test de connexion réussi' : 'test de connexion échoué', fields.name);
    send(200, { ...r, known: !!expected && r.fp === expected });
  });

  router.post('/api/hosts', ({ req, send, body, sid }) => {
    if (body.kind === 'rdp') {
      const fields = rdpHostFields(body);
      if (!fields) return send(400, { error: 'Champs invalides : nom, adresse et port RDP (1-65535) requis' });
      fields.group = canonicalGroup(fields.group, db.settings.groups);
      const id = crypto.randomUUID();
      const secret = mergeSecret({}, body);
      const created = { id, ...fields, secret: sealHost(id, secret) };
      db.hosts.push(created); save();
      audit(req, 'bureau RDP ajouté', fields.name);
      return send(201, publicHost(created));
    }
    if (body.kind === 'vnc') {
      const fields = vncHostFields(body);
      if (!fields) return send(400, { error: 'Champs invalides : nom, adresse et port VNC (1-65535) requis' });
      fields.group = canonicalGroup(fields.group, db.settings.groups);
      const id = crypto.randomUUID();
      const secret = mergeSecret({}, body);
      const created = { id, ...fields, secret: sealHost(id, secret) };
      db.hosts.push(created); save();
      audit(req, 'bureau VNC ajouté', fields.name);
      return send(201, publicHost(created));
    }
    const fields = hostFields(body);
    if (!fields) return send(400, BAD_FIELDS);
    fields.group = canonicalGroup(fields.group, db.settings.groups);
    const secret = mergeSecret({}, body), fp = fpOf(sid, fields, body);
    if (!hasCredential(secret)) return send(400, NO_SECRET);
    const id = crypto.randomUUID();
    const created = { id, ...fields, ...(fp && { fp }), secret: sealHost(id, secret) };
    db.hosts.push(created); save();
    audit(req, 'serveur ajouté', fields.name);
    send(201, publicHost(created));
  });

  // Toute modification d'un serveur ferme ses connexions SFTP et oublie ses analyses.
  router.put(ONE, ({ req, send, body, sid, params: [id] }) => {
    const host = findHost(id);
    if (!host) return send(404);
    if (host.kind === 'rdp') {
      const fields = rdpHostFields(body);
      if (!fields) return send(400, { error: 'Champs invalides : nom, adresse et port RDP (1-65535) requis' });
      fields.group = canonicalGroup(fields.group, db.settings.groups);
      const moved = !sameTarget(host, fields) || (host.domain || '') !== (fields.domain || '');
      let old = {};
      if (!moved) { try { old = unsealHost(host); } catch {} }
      const secret = mergeSecret(old, body);
      hostChanged(host.id);
      delete host.mac; delete host.wolBroadcast;
      Object.assign(host, fields, { secret: sealHost(host.id, secret) });
      delete host.fp;
      save(); audit(req, 'bureau RDP modifié', host.name);
      return send(200, publicHost(host));
    }
    if (host.kind === 'vnc') {
      const fields = vncHostFields(body);
      if (!fields) return send(400, { error: 'Champs invalides : nom, adresse et port VNC (1-65535) requis' });
      fields.group = canonicalGroup(fields.group, db.settings.groups);
      const moved = !sameTarget(host, fields);
      let old = {};
      if (!moved) { try { old = unsealHost(host); } catch {} }
      const secret = mergeSecret(old, body);
      hostChanged(host.id);
      delete host.mac; delete host.wolBroadcast;
      Object.assign(host, fields, { secret: sealHost(host.id, secret) });
      delete host.fp;
      save(); audit(req, 'bureau VNC modifié', host.name);
      return send(200, publicHost(host));
    }
    if (body.kind === 'rdp' || body.kind === 'vnc') return send(400, { error: 'Impossible de convertir un serveur SSH en bureau distant' });
    const fields = hostFields(body), fp = fields && fpOf(sid, fields, body);
    if (!fields) return send(400, BAD_FIELDS);
    fields.group = canonicalGroup(fields.group, db.settings.groups);
    const moved = !sameTarget(host, fields);
    let old = {};
    if (!moved) { try { old = unsealHost(host); } catch {} }
    const secret = mergeSecret(old, body);
    if (!hasCredential(secret)) return send(400, moved ? MOVED : NO_SECRET);
    hostChanged(host.id);
    delete host.mac; delete host.wolBroadcast;
    Object.assign(host, fields, { secret: sealHost(host.id, secret) });
    // Une empreinte confirmée ne se remplace pas ici (seulement par « Vérifier l'empreinte », avec le mot de passe).
    if (moved) { if (fp) host.fp = fp; else delete host.fp; }
    else if (fp && !host.fp) host.fp = fp;
    save(); audit(req, 'serveur modifié', host.name);
    send(200, publicHost(host));
  });

  // Ouverture au clic propre à une machine ; null = suivre le réglage général.
  router.put(/^\/api\/hosts\/([\w-]+)\/open$/, ({ send, body, params: [id] }) => {
    const host = findHost(id);
    if (!host) return send(404, { error: 'Serveur introuvable' });
    if (body.open !== null && !OPEN_MODES.includes(body.open)) return send(400, { error: 'Choix d’ouverture invalide' });
    if (body.open === null) delete host.open; else host.open = body.open;
    save();
    send(200, publicHost(host));
  });

  // Apparence dans la liste (icône ou lettres, couleur) ; null = par défaut (initiales, teinte tirée du nom).
  router.put(/^\/api\/hosts\/([\w-]+)\/look$/, ({ send, body, params: [id] }) => {
    const host = findHost(id);
    if (!host) return send(404, { error: 'Serveur introuvable' });
    const look = cleanLook(body.look);
    if (look === undefined) return send(400, { error: 'Apparence invalide' });
    if (look) host.look = look; else delete host.look;
    save();
    send(200, publicHost(host));
  });

  // Groupes : la liste entière (ordre, noms, apparences), et au besoin une opération sur les serveurs :
  // rename { from, to } renomme le groupe chez ses serveurs ; remove « nom » les remet sans groupe ;
  // assign { id, group } range un serveur dans un groupe ('' : sans groupe).
  router.put('/api/groups', ({ req, send, body }) => {
    const groups = cleanGroups(body.groups);
    if (!groups) return send(400, { error: 'Groupes invalides : chaque groupe a un nom unique (100 caractères au plus) et un style' });
    const names = new Set(groups.map(g => g.name));
    let note = '';
    if (body.rename) {
      const from = groupName(body.rename.from), to = groupName(body.rename.to);
      if (!from || !to || !names.has(to)) return send(400, { error: 'Renommage invalide' });
      for (const h of db.hosts) if (h.group && sameGroup(h.group, from)) h.group = to;
      note = `${from} → ${to}`;
    }
    if (body.remove != null) {
      const name = groupName(body.remove);
      if (!name || names.has(name)) return send(400, { error: 'Suppression invalide' });
      for (const h of db.hosts) if (h.group && sameGroup(h.group, name)) h.group = '';
      note = `${name} supprimé`;
    }
    if (body.assign) {
      const host = findHost(body.assign.id), to = body.assign.group === '' ? '' : groupName(body.assign.group);
      if (!host) return send(404, { error: 'Serveur introuvable' });
      if (to === null || (to && !names.has(to))) return send(400, { error: 'Groupe inconnu' });
      host.group = to;
    }
    const before = (db.settings.groups || []).length;
    db.settings.groups = groups;
    save();
    if (note || groups.length !== before) audit(req, 'groupes modifiés', note || `${groups.length} groupe${groups.length > 1 ? 's' : ''}`);
    send(200, { groups, hosts: db.hosts.map(publicHost) });
  });

  /* « Vérifier l'empreinte » (remplace l'ancien « Oublier », qui laissait la prochaine connexion, même automatique,
     accepter n'importe quelle clé et lui envoyer le mot de passe enregistré). 1. Voir l'empreinte présentée, sans
     s'authentifier. 2. L'accepter, avec le mot de passe (et la 2FA), seulement si CometSSH l'a lui-même vue. */
  router.post(/^\/api\/hosts\/([\w-]+)\/probe-fp$/, async ({ req, send, sid, params: [id] }) => {
    const host = findHost(id);
    if (!host) return send(404);
    if (host.kind === 'rdp' || host.kind === 'vnc') return send(400, { error: 'Opération réservée aux serveurs SSH' });
    if (!probeAllowed(sid)) return send(429, TOO_MANY_PROBES);
    const p = await probeFingerprint(host);
    if (!p.ok) return send(502, { error: `Serveur injoignable : ${p.error}` });
    noteSeen(sid, host, p.fp);
    audit(req, 'empreinte vérifiée', host.name);
    send(200, { fp: p.fp, type: p.type, stored: host.fp || null, known: host.fp === p.fp });
  });
  router.post(/^\/api\/hosts\/([\w-]+)\/accept-fp$/, async ctx => {
    const { req, send, body, sid, params: [id] } = ctx;
    const host = findHost(id);
    if (!host) return send(404);
    if (host.kind === 'rdp' || host.kind === 'vnc') return send(400, { error: 'Opération réservée aux serveurs SSH' });
    if (!FP.test(body.fp || '') || !wasSeen(sid, host, body.fp))
      return send(400, { error: 'Empreinte inconnue : cliquez d’abord sur « Vérifier l’empreinte »' });
    if (!await confirmed(ctx)) return;
    hostChanged(host.id);
    host.fp = body.fp; save(); audit(req, 'empreinte acceptée', `${host.name} ${body.fp}`);
    send(200, publicHost(host));
  });

  // Jeton de session RDCleanPath natif à usage unique pour la connexion directe en 1 clic.
  router.post(/^\/api\/hosts\/([\w-]+)\/rdp-session$/, async ({ req, send, sid, params: [id] }) => {
    const rdpgw = require('../rdpgw');
    const host = findHost(id);
    if (!host || host.kind !== 'rdp') return send(404, { error: 'Bureau RDP introuvable' });
    if (!probeAllowed(sid)) return send(429, TOO_MANY_PROBES);
    let ip;
    try { ip = await resolveTarget(host.address); }
    catch (e) { return send(403, { error: e.message || 'Adresse du serveur refusée' }); }
    const port = host.port || 3389;
    const destination = `${ip}:${port}`;
    const token = rdpgw.issueToken({ sid, ip, port, servername: host.address, destination });
    let s = {};
    try { s = unsealHost(host); } catch {}
    audit(req, 'connexion IronRDP', host.name);
    send(200, {
      token,
      destination,
      username: host.username || '',
      domain: host.domain || '',
      password: s.rdpPassword || '',
      wsPath: '/jet/rdp',
    });
  });

  // Jeton de session VNC natif à usage unique pour le relais WebSocket ↔ TCP (/jet/vnc).
  router.post(/^\/api\/hosts\/([\w-]+)\/vnc-session$/, async ({ req, send, sid, params: [id] }) => {
    const vncgw = require('../vncgw');
    const host = findHost(id);
    if (!host || host.kind !== 'vnc') return send(404, { error: 'Bureau VNC introuvable' });
    if (!probeAllowed(sid)) return send(429, TOO_MANY_PROBES);
    let ip;
    try { ip = await resolveTarget(host.address); }
    catch (e) { return send(403, { error: e.message || 'Adresse du serveur refusée' }); }
    const port = host.port || 5900;
    const token = vncgw.issueToken({ sid, ip, port });
    let s = {};
    try { s = unsealHost(host); } catch {}
    audit(req, 'connexion VNC', host.name);
    send(200, {
      token,
      wsPath: '/jet/vnc',
      username: host.username || '',
      password: s.vncPassword || '',
    });
  });

  // Wake-on-LAN : envoie un paquet magique UDP (port 9) à l'adresse MAC enregistrée sur la fiche.
  router.post(/^\/api\/hosts\/([\w-]+)\/wol$/, async ({ req, send, sid, params: [id] }) => {
    const host = findHost(id);
    if (!host) return send(404, { error: 'Serveur introuvable' });
    if (!host.mac) return send(400, { error: 'Aucune adresse MAC renseignée pour cette machine' });
    if (!probeAllowed(sid)) return send(429, TOO_MANY_PROBES);
    try {
      const r = await wol.wake(host.mac, { broadcast: host.wolBroadcast || '255.255.255.255' });
      audit(req, 'Wake-on-LAN envoyé', `${host.name} (${r.mac})`);
      send(200, { ok: true, mac: r.mac, broadcast: r.broadcast });
    } catch (e) {
      send(500, { error: `Envoi Wake-on-LAN impossible : ${e.message}` });
    }
  });

  router.delete(ONE, ({ req, send, params: [id] }) => {
    const host = findHost(id);
    if (!host) return send(404);
    hostChanged(host.id);
    db.hosts.splice(db.hosts.indexOf(host), 1); save();
    audit(req, 'serveur supprimé', host.name);
    send(200);
  });
};
module.exports.rdpHostFields = rdpHostFields;
module.exports.vncHostFields = vncHostFields;
