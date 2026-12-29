'use strict';
/* Notifications (Paramètres › Notifications, et l'étape « Alertes » de l'assistant de première installation).
   Tout ce qui réduirait les alertes (couper un canal, retirer un évènement, changer l'adresse, le jeton ou le serveur d'envoi
   déjà réglés) demande le mot de passe (et la 2FA) : une session volée ne peut pas faire taire CometSSH en silence. */
const { save, audit } = require('../store');
const { confirmed } = require('../confirm');
const notify = require('../notify');
const monitor = require('../monitor');

// Adresse Gotify refusée : message clair, surtout pour http:// (HTTPS obligatoire).
const badUrl = raw => ({ error: /^\s*http:\/\//i.test(String(raw || '')) ? notify.NOT_HTTPS : 'Adresse Gotify invalide : par exemple https://gotify.mondomaine.fr', field: 'url' });

const view = () => {
  const c = notify.config() || {}, e = notify.email() || {}, nf = notify.ntfyCfg() || {}, dc = notify.discordCfg() || {};
  return {
    enabled: !!c.enabled, url: c.url || '', hasToken: !!notify.token(), events: notify.events(),
    insecureUrl: !!c.url && !notify.isHttps(c.url),      // adresse http:// enregistrée avant l'obligation du HTTPS
    email: { enabled: !!e.enabled, host: e.host || '', port: e.port || 587, security: e.security || 'auto', user: e.user || '',
      from: e.from || '', to: e.to || [], hasPassword: !!notify.mailPassword() },
    ntfy: { enabled: !!nf.enabled, url: nf.url || '', hasToken: !!notify.ntfyToken() },
    discord: { enabled: !!dc.enabled, hasUrl: !!notify.discordUrl() },
    status: monitor.status(),
  };
};

// Réglages e-mail reçus → { value } (champs fournis, vérifiés) ou { error, field }.
// hasPassword : un mot de passe est déjà connu (par défaut : celui enregistré ici).
function emailPatch(b, cur = {}, hasPassword = !!notify.mailPassword()) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'Réglages e-mail invalides' };
  const v = {};
  if (b.enabled !== undefined) { if (typeof b.enabled !== 'boolean') return { error: 'Valeur invalide' }; v.enabled = b.enabled; }
  if (b.host !== undefined) {
    const h = String(b.host).trim().toLowerCase();
    if (h && !notify.validHost(h)) return { error: 'Serveur d’envoi invalide : par exemple smtp.gmail.com', field: 'mailHost' };
    v.host = h;
  }
  if (b.port !== undefined) {
    const p = Number(b.port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) return { error: 'Port invalide : 465 ou 587 le plus souvent', field: 'mailPort' };
    v.port = p;
  }
  if (b.security !== undefined) { if (!notify.SECURITY.includes(b.security)) return { error: 'Chiffrement invalide' }; v.security = b.security; }
  if (b.user !== undefined) {
    if (typeof b.user !== 'string' || b.user.length > 254 || /[\r\n\0]/.test(b.user)) return { error: 'Identifiant invalide', field: 'mailUser' };
    v.user = b.user.trim();
  }
  if (b.password !== undefined && b.password !== '') {
    if (typeof b.password !== 'string' || b.password.length > 500 || /[\r\n\0]/.test(b.password)) return { error: 'Mot de passe invalide', field: 'mailPassword' };
    v.password = b.password;
  }
  if (b.from !== undefined) {
    const f = String(b.from).trim();
    if (f && !notify.validAddress(f)) return { error: 'Adresse d’expédition invalide : par exemple moi@gmail.com', field: 'mailFrom' };
    v.from = f;
  }
  if (b.to !== undefined) {
    const to = notify.addressList(b.to);
    if (to.length > 5) return { error: 'Cinq destinataires au plus', field: 'mailTo' };
    const bad = to.find(t => !notify.validAddress(t));
    if (bad) return { error: `Adresse invalide : ${bad}`, field: 'mailTo' };
    v.to = to;
  }
  const n = { ...cur, ...v };
  if (n.security === 'none' && n.user) return { error: 'Sans chiffrement, le mot de passe circulerait en clair : choisissez TLS ou STARTTLS, ou retirez l’identifiant (relais local)', field: 'mailUser' };
  if (n.enabled) {
    if (!n.host) return { error: 'Indiquez le serveur d’envoi', field: 'mailHost' };
    if (!n.from) return { error: 'Indiquez l’adresse d’expédition', field: 'mailFrom' };
    if (!n.to?.length) return { error: 'Indiquez au moins un destinataire', field: 'mailTo' };
    if (n.user && !v.password && !hasPassword) return { error: 'Indiquez le mot de passe du compte d’envoi', field: 'mailPassword' };
  }
  return { value: v };
}

/* ---------- Sauvegarde (src/routes/backup.js) ----------
   Réglages exportés : sans jeton ni mot de passe, qui partent à part (backupSecrets), chiffrés avec la phrase de passe. */
function backupView() {
  const c = notify.config();
  if (!c) return null;
  const e = notify.email() || {}, nf = notify.ntfyCfg() || {}, dc = notify.discordCfg() || {};
  return { gotify: { enabled: !!c.enabled, url: c.url || '' }, events: notify.events(),
    email: { enabled: !!e.enabled, host: e.host || '', port: e.port || 587, security: e.security || 'auto', user: e.user || '', from: e.from || '', to: e.to || [] },
    ntfy: { enabled: !!nf.enabled, url: nf.url || '' },
    discord: { enabled: !!dc.enabled } };
}
function backupSecrets() {
  const s = {}, t = notify.token(), p = notify.mailPassword(), nt = notify.ntfyToken(), du = notify.discordUrl();
  if (t) s.token = t;
  if (p) s.password = p;
  if (nt) s.ntfyToken = nt;
  if (du) s.discordUrl = du;
  return s;
}
/* Réglages d'une sauvegarde → { patch } pour notify.setConfig, ou { error }. Mêmes contrôles que Paramètres › Notifications.
   Sans jeton (ou mot de passe) dans le fichier : celui d'ici est gardé s'il sert à la même adresse (au même compte d'envoi),
   sinon effacé ; le canal reste alors réglé mais inactif tant qu'on ne l'a pas ressaisi. */
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
function fromBackup(n, secrets = {}) {
  const bad = what => ({ error: `Réglages de notification invalides dans ce fichier (${what})` });
  if (!isObject(n)) return bad('format');
  if (!isObject(secrets)) return bad('jeton ou mot de passe');
  const patch = {};
  if (n.gotify !== undefined) {
    const g = n.gotify;
    if (!isObject(g) || typeof g.enabled !== 'boolean') return bad('Gotify');
    const url = g.url === '' || g.url == null ? '' : notify.cleanUrl(g.url);
    if (url === null) return { error: 'Gotify : ' + badUrl(g.url).error };
    if (g.enabled && !url) return bad('Gotify activé sans adresse');
    patch.url = url; patch.enabled = g.enabled;
    if (secrets.token !== undefined) {
      if (!notify.validToken(secrets.token)) return bad('jeton Gotify');
      patch.token = secrets.token;
    } else if (url !== (notify.config()?.url || '')) patch.token = '';
  }
  if (n.events !== undefined) {
    if (!isObject(n.events) || Object.entries(n.events).some(([k, v]) => !notify.EVENTS.includes(k) || typeof v !== 'boolean')) return bad('évènements');
    patch.events = n.events;
  }
  if (n.email !== undefined) {
    if (!isObject(n.email)) return bad('e-mail');
    const fields = Object.fromEntries(['enabled', 'host', 'port', 'security', 'user', 'from', 'to'].filter(k => n.email[k] !== undefined).map(k => [k, n.email[k]]));
    if (fields.to !== undefined && !Array.isArray(fields.to)) return bad('destinataires');
    if (secrets.password !== undefined) fields.password = secrets.password;
    const r = emailPatch(fields, {}, true);
    if (r.error) return { error: 'E-mail : ' + r.error };
    const cur = notify.email() || {};
    if (secrets.password === undefined && ((r.value.host ?? '') !== (cur.host || '') || (r.value.user ?? '') !== (cur.user || ''))) r.value.password = '';
    patch.email = r.value;
  }
  if (n.ntfy !== undefined) {
    if (!isObject(n.ntfy) || typeof n.ntfy.enabled !== 'boolean') return bad('ntfy');
    const url = n.ntfy.url === '' || n.ntfy.url == null ? '' : notify.cleanUrl(n.ntfy.url);
    if (url === null) return bad('adresse ntfy');
    if (n.ntfy.enabled && !url) return bad('ntfy activé sans adresse');
    const np = { enabled: n.ntfy.enabled, url };
    if (secrets.ntfyToken !== undefined) {
      if (!notify.validToken(secrets.ntfyToken)) return bad('jeton ntfy');
      np.token = secrets.ntfyToken;
    } else if (url !== (notify.ntfyCfg()?.url || '')) np.token = '';
    patch.ntfy = np;
  }
  if (n.discord !== undefined) {
    if (!isObject(n.discord) || typeof n.discord.enabled !== 'boolean') return bad('Discord');
    const rawUrl = secrets.discordUrl !== undefined ? secrets.discordUrl : n.discord.url;
    const dp = { enabled: n.discord.enabled };
    if (rawUrl !== undefined) {
      const url = rawUrl === '' || rawUrl == null ? '' : notify.cleanUrl(rawUrl);
      if (url === null) return bad('adresse Discord');
      dp.url = url;
    }
    patch.discord = dp;
  }
  return { patch };
}
// Ce qui reste à ressaisir après une restauration : 'token' (Gotify), 'password' (compte d'envoi des e-mails), 'discordUrl' (Discord).
const missingSecrets = () => [
  notify.config()?.enabled && notify.config().url && !notify.token() && 'token',
  notify.email()?.enabled && notify.email().user && !notify.mailPassword() && 'password',
  notify.discordCfg()?.enabled && !notify.discordUrl() && 'discordUrl',
].filter(Boolean);

let lastTest = 0;

module.exports = router => {
  router.get('/api/notify', ({ send }) => send(200, view()));

  router.put('/api/notify', async ctx => {
    const { body, send, req } = ctx, cur = notify.config(), curMail = notify.email() || {}, curNtfy = notify.ntfyCfg() || {}, curDiscord = notify.discordCfg() || {};
    const patch = {};
    if (body.url !== undefined) {
      const url = body.url === '' ? '' : notify.cleanUrl(body.url);
      if (url === null) return send(400, badUrl(body.url));
      patch.url = url;
    }
    if (body.token !== undefined && body.token !== '') {
      if (!notify.validToken(body.token)) return send(400, { error: 'Jeton invalide : copiez-le tel quel depuis Gotify', field: 'token' });
      patch.token = body.token;
    }
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') return send(400, { error: 'Valeur invalide' });
      patch.enabled = body.enabled;
    }
    if (body.events !== undefined) {
      if (!body.events || typeof body.events !== 'object' || Object.entries(body.events).some(([k, v]) => !notify.EVENTS.includes(k) || typeof v !== 'boolean'))
        return send(400, { error: 'Évènements invalides' });
      patch.events = body.events;
    }
    if (body.email !== undefined) {
      const r = emailPatch(body.email, curMail);
      if (r.error) return send(400, { error: r.error, field: r.field });
      patch.email = r.value;
    }
    if (body.ntfy !== undefined) {
      if (!isObject(body.ntfy)) return send(400, { error: 'Réglages ntfy invalides' });
      const np = {};
      if (body.ntfy.url !== undefined) {
        const u = body.ntfy.url === '' ? '' : notify.cleanUrl(body.ntfy.url);
        if (u === null) return send(400, { error: 'Adresse ntfy invalide (https:// requis, ex. https://ntfy.sh/mon-topic)', field: 'ntfyUrl' });
        np.url = u;
      }
      if (body.ntfy.token !== undefined && body.ntfy.token !== '') {
        if (!notify.validToken(body.ntfy.token)) return send(400, { error: 'Jeton ntfy invalide', field: 'ntfyToken' });
        np.token = body.ntfy.token;
      }
      if (body.ntfy.enabled !== undefined) {
        if (typeof body.ntfy.enabled !== 'boolean') return send(400, { error: 'Valeur invalide' });
        np.enabled = body.ntfy.enabled;
      }
      const nextN = { url: np.url ?? curNtfy.url ?? '', enabled: np.enabled ?? !!curNtfy.enabled };
      if (nextN.enabled && !nextN.url) return send(400, { error: 'Indiquez l’adresse de votre topic ntfy en https://', field: 'ntfyUrl' });
      patch.ntfy = np;
    }
    if (body.discord !== undefined) {
      if (!isObject(body.discord)) return send(400, { error: 'Réglages Discord invalides' });
      const dp = {};
      if (body.discord.url !== undefined && body.discord.url !== '') {
        const u = notify.cleanUrl(body.discord.url);
        if (u === null) return send(400, { error: 'URL de webhook Discord invalide (https:// requis)', field: 'discordUrl' });
        dp.url = u;
      }
      if (body.discord.enabled !== undefined) {
        if (typeof body.discord.enabled !== 'boolean') return send(400, { error: 'Valeur invalide' });
        dp.enabled = body.discord.enabled;
      }
      const nextD = { url: dp.url ?? notify.discordUrl(), enabled: dp.enabled ?? !!curDiscord.enabled };
      if (nextD.enabled && !nextD.url) return send(400, { error: 'Indiquez l’URL du webhook Discord en https://', field: 'discordUrl' });
      patch.discord = dp;
    }
    const next = { url: patch.url ?? cur?.url ?? '', enabled: patch.enabled ?? !!cur?.enabled };
    if (next.enabled && (!next.url || !(patch.token || notify.token())))
      return send(400, { error: 'Indiquez l’adresse de Gotify et le jeton de l’application', field: next.url ? 'token' : 'url' });

    // Moins d'alertes qu'avant, ou changement des destinataires : identité confirmée.
    const sameList = (a = [], b = []) => a.length === b.length && a.every(x => b.includes(x));
    const ev = notify.events(), em = patch.email || {}, nf = patch.ntfy || {}, dc = patch.discord || {};
    const gotifyWeaker = notify.gotifyActive() && (patch.enabled === false || (patch.url !== undefined && patch.url !== cur.url) || (patch.token !== undefined && patch.token !== notify.token()));
    const mailWeaker = notify.emailActive() && (em.enabled === false || (em.password !== undefined && em.password !== notify.mailPassword())
      || ['host', 'port', 'security', 'user', 'from'].some(k => em[k] !== undefined && em[k] !== curMail[k])
      || (em.to && !sameList(em.to, curMail.to || [])));
    const ntfyWeaker = notify.ntfyActive() && (nf.enabled === false || (nf.url !== undefined && nf.url !== curNtfy.url) || (nf.token !== undefined && nf.token !== notify.ntfyToken()));
    const discordWeaker = notify.discordActive() && (dc.enabled === false || (dc.url !== undefined && dc.url !== notify.discordUrl()));
    const eventsWeaker = notify.active() && patch.events && notify.EVENTS.some(k => ev[k] && patch.events[k] === false);
    if (gotifyWeaker || mailWeaker || ntfyWeaker || discordWeaker || eventsWeaker) {
      if (body.current === undefined) return send(403, { error: 'Confirmez votre identité', confirm: true });
      if (!await confirmed(ctx)) return;
    }
    const wasGotify = notify.gotifyActive(), wasMail = notify.emailActive(), wasNtfy = notify.ntfyActive(), wasDiscord = notify.discordActive();
    notify.setConfig(patch);
    save();
    const changes = [
      wasGotify !== notify.gotifyActive() && `Gotify ${notify.gotifyActive() ? 'activé' : 'coupé'}`,
      wasMail !== notify.emailActive() && `e-mail ${notify.emailActive() ? 'activé' : 'coupé'}`,
      wasNtfy !== notify.ntfyActive() && `ntfy ${notify.ntfyActive() ? 'activé' : 'coupé'}`,
      wasDiscord !== notify.discordActive() && `Discord ${notify.discordActive() ? 'activé' : 'coupé'}`,
    ].filter(Boolean);
    audit(req, 'notifications réglées', changes.join(', '));
    monitor.kick();
    send(200, view());
  });

  // Message d'essai, avec les réglages saisis (ou ceux enregistrés) : channel « gotify » (par défaut), « email », « ntfy » ou « discord ».
  router.post('/api/notify/test', async ({ body, send, req }) => {
    if (Date.now() - lastTest < 3000) return send(429, { error: 'Patientez quelques secondes avant un nouvel essai' });
    lastTest = Date.now();
    const msg = { title: 'Essai réussi', priority: 5,
      message: 'Les notifications de CometSSH arrivent bien ici. Vous serez prévenu si un serveur devient injoignable, en cas d’alerte de sécurité ou de disque presque plein.' };
    let r;
    if (body.channel === 'email') {
      const cur = notify.email() || {};
      const p = emailPatch({ ...body.email, enabled: true }, cur);
      if (p.error) return send(400, { error: p.error, field: p.field });
      const e = { ...cur, ...p.value };
      // Le mot de passe enregistré ne sert qu'au même compte, sur le même serveur.
      const pass = p.value.password || (e.host === cur.host && e.user === cur.user ? notify.mailPassword() : '');
      if (e.user && !pass) return send(400, { error: 'Indiquez le mot de passe du compte d’envoi', field: 'mailPassword' });
      r = await notify.mail(msg, e, pass);
      audit(req, r.ok ? 'e-mail d’essai envoyé' : 'e-mail d’essai échoué', e.to.join(', '));
    } else if (body.channel === 'ntfy') {
      const rawUrl = body.ntfy?.url ?? notify.ntfyCfg()?.url;
      const url = rawUrl ? notify.cleanUrl(rawUrl) : null;
      if (!url) return send(400, { error: 'Adresse ntfy invalide (https:// requis)', field: 'ntfyUrl' });
      const tok = body.ntfy?.token || (url === notify.ntfyCfg()?.url ? notify.ntfyToken() : '');
      if (tok && !notify.validToken(tok)) return send(400, { error: 'Jeton ntfy invalide', field: 'ntfyToken' });
      r = await notify.ntfy({ ...msg, title: 'CometSSH : essai réussi' }, url, tok);
      audit(req, r.ok ? 'notification ntfy d’essai envoyée' : 'notification ntfy d’essai échouée');
    } else if (body.channel === 'discord') {
      const rawUrl = body.discord?.url || notify.discordUrl();
      const url = rawUrl ? notify.cleanUrl(rawUrl) : null;
      if (!url) return send(400, { error: 'URL de webhook Discord invalide (https:// requis)', field: 'discordUrl' });
      r = await notify.discord({ ...msg, title: 'CometSSH : essai réussi' }, url);
      audit(req, r.ok ? 'notification Discord d’essai envoyée' : 'notification Discord d’essai échouée');
    } else {
      const url = body.url ? notify.cleanUrl(body.url) : notify.config()?.url;
      if (!url) return send(400, badUrl(body.url));
      const tok = body.token || (url === notify.config()?.url ? notify.token() : '');
      if (!notify.validToken(tok)) return send(400, { error: 'Collez le jeton de l’application Gotify', field: 'token' });
      r = await notify.gotify({ ...msg, title: 'CometSSH : essai réussi' }, url, tok);
      audit(req, r.ok ? 'notification d’essai envoyée' : 'notification d’essai échouée');
    }
    send(r.ok ? 200 : 502, r.ok ? { ok: true, ...(r.security && { security: r.security }) } : { error: r.error });
  });

  // Vérifier tout de suite (bouton « Vérifier maintenant »).
  router.post('/api/notify/check', async ({ send }) => {
    if (!notify.active()) return send(409, { error: 'Activez d’abord les notifications' });
    await monitor.runOnce();
    send(200, view());
  });
};
Object.assign(module.exports, { backupView, backupSecrets, fromBackup, missingSecrets });
