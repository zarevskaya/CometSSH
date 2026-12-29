'use strict';
/* Notifications : deux canaux, Gotify (serveur de notifications auto-hébergé, avec une application Android) et e-mail.
   Réglages dans db.notify :
     { enabled, url, secret: seal({ token }),                                         ← Gotify
       email: { enabled, host, port, security, user, from, to: [], secret: seal({ password }) },
       events: { down, security, disk } }                                             ← communs aux deux canaux
   Jeton et mot de passe sont chiffrés comme les identifiants des serveurs. Un autre canal s'ajoute à côté de CHANNELS. */
const https = require('https');
const { db, seal, unseal, record } = require('./store');
const { sendMail, validAddress } = require('./smtp');
const { resolveNotifyTarget } = require('./net');

const EVENTS = ['down', 'security', 'disk', 'backup', 'updates'];
const DEFAULT_EVENTS = { down: true, security: true, disk: true, backup: true, updates: true };
const SECURITY = ['auto', 'tls', 'starttls', 'none'];   // auto : TLS ou STARTTLS, détecté à l'envoi

const config = () => db.notify || null;
const events = () => ({ ...DEFAULT_EVENTS, ...(db.notify?.events || {}) });
const opened = (s, k) => { try { return s ? unseal(s)[k] || '' : ''; } catch { return ''; } };
const token = () => opened(db.notify?.secret, 'token');
const mailPassword = () => opened(db.notify?.email?.secret, 'password');
const email = () => db.notify?.email || null;
const ntfyCfg = () => db.notify?.ntfy || null;
const ntfyToken = () => opened(db.notify?.ntfy?.secret, 'token');
const discordCfg = () => db.notify?.discord || null;
const discordUrl = () => opened(db.notify?.discord?.secret, 'url') || db.notify?.discord?.url || '';

const gotifyActive = () => !!(db.notify?.enabled && db.notify.url && token());
const emailReady = e => !!(e?.host && e.port && e.from && e.to?.length);
const emailActive = () => !!(email()?.enabled && emailReady(email()) && (!email().user || mailPassword()));
const ntfyActive = () => !!(ntfyCfg()?.enabled && ntfyCfg().url && isHttps(ntfyCfg().url));
const discordActive = () => !!(discordCfg()?.enabled && discordUrl() && isHttps(discordUrl()));
const active = () => gotifyActive() || emailActive() || ntfyActive() || discordActive();

/* ---------- Validation ---------- */
/* Adresse du serveur Gotify : HTTPS obligatoire (choix de sécurité : sans chiffrement, le jeton et le contenu des alertes
   passeraient en clair sur le réseau), sans identifiants ni paramètres. Renvoie l'adresse nettoyée, ou null. */
const NOT_HTTPS = 'Gotify doit être en HTTPS (adresse en https://) : sans chiffrement, le jeton et vos alertes passeraient en clair sur le réseau';
const isHttps = url => typeof url === 'string' && /^https:\/\//i.test(url);
function cleanUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 500) return null;
  let u;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return null;
  return u.href.replace(/\/+$/, '');
}
const validToken = t => typeof t === 'string' && /^[\x21-\x7e]{1,200}$/.test(t);
const validHost = h => typeof h === 'string' && h.length <= 253 && /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(h);
const addressList = v => (Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map(x => String(x).trim()).filter(Boolean);

/* ---------- Canaux ---------- */
// Requête HTTPS épinglée sur le résultat DNS vérifié (sans suivi de redirection).
function postHttps(url, headers, body, lookup, timeout = 10000) {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search, method: 'POST', lookup,
      headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
    }, res => {
      res.resume();
      resolve({ status: res.statusCode || 0 });
    });
    req.setTimeout(timeout, () => req.destroy(Object.assign(new Error('délai dépassé'), { name: 'TimeoutError' })));
    req.on('error', reject);
    req.end(body);
  });
}

// Envoie un message Gotify. Renvoie { ok } ou { ok: false, error } (jamais d'exception).
async function gotify({ title, message, priority = 5 }, url = config()?.url, tok = token()) {
  if (!url || !tok) return { ok: false, error: 'Gotify n’est pas configuré' };
  // Vérifié aussi ici, au dernier moment : une adresse http:// enregistrée avant cette règle ne reçoit jamais le jeton.
  if (!isHttps(url)) return { ok: false, error: NOT_HTTPS };
  const target = await resolveNotifyTarget(new URL(url).hostname);
  if (target.error) return { ok: false, error: `Gotify : ${target.error}` };
  if (!target.lookup) return { ok: false, error: 'Gotify injoignable (adresse introuvable)' };
  try {
    // Jeton dans un en-tête plutôt que dans l'adresse : il n'apparaît pas dans les journaux d'un proxy.
    // User-Agent explicite : sans lui, certains reverse proxies anti-bot (Cosmos, WAF…) répondent 403.
    const r = await postHttps(url + '/message', { 'Content-Type': 'application/json', 'User-Agent': 'CometSSH', 'X-Gotify-Key': tok },
      JSON.stringify({ title, message, priority }), target.lookup, 10000);
    if (r.status >= 200 && r.status < 300) return { ok: true };
    // Pas de redirection : elle pourrait mener ailleurs, ou vers http://, avec le jeton.
    if (r.status >= 300 && r.status < 400)
      return { ok: false, error: 'Gotify a répondu par une redirection, refusée par sécurité : indiquez l’adresse exacte de Gotify, en https://' };
    if (r.status === 401 || r.status === 403) return { ok: false, error: 'jeton refusé par Gotify : utilisez le jeton d’une « Application » (pas celui d’un client)' };
    if (r.status === 404) return { ok: false, error: 'adresse incorrecte : Gotify ne répond pas à cet endroit (vérifiez l’adresse, sans /message à la fin)' };
    return { ok: false, error: `Gotify a répondu ${r.status}` };
  } catch (e) {
    const code = e.code || e.cause?.code, msg = e.cause?.message || e.message;
    const why = e.name === 'TimeoutError' ? 'délai dépassé' : code === 'ENOTFOUND' ? 'adresse introuvable'
      : code === 'ECONNREFUSED' ? 'connexion refusée' : /certificate|self.signed|SSL|CERT_/i.test(msg + ' ' + (code || '')) ? 'certificat HTTPS refusé' : msg;
    return { ok: false, error: `Gotify injoignable (${why})` };
  }
}

// Envoie un e-mail avec les réglages donnés (ou enregistrés).
async function mail({ title, message }, e = email(), pass = mailPassword()) {
  if (!e?.host) return { ok: false, error: 'L’e-mail n’est pas configuré' };
  const target = await resolveNotifyTarget(e.host);
  if (target.error) return { ok: false, error: `serveur d’envoi : ${target.error}` };
  if (!target.lookup) return { ok: false, error: 'serveur d’envoi introuvable : vérifiez son nom' };
  return sendMail({ host: e.host, port: e.port, security: e.security, user: e.user, pass, from: e.from, to: e.to, lookup: target.lookup,
    subject: '[CometSSH] ' + title,
    text: `${message}\n\n--\nCometSSH · pour changer ces alertes : Paramètres › Notifications.` });
}

// Envoie un message ntfy (HTTPS obligatoire, jeton Bearer facultatif).
async function ntfy({ title, message, priority = 5 }, url = ntfyCfg()?.url, tok = ntfyToken()) {
  if (!url) return { ok: false, error: 'ntfy n’est pas configuré' };
  if (!isHttps(url)) return { ok: false, error: 'ntfy doit être en HTTPS (adresse en https://)' };
  const target = await resolveNotifyTarget(new URL(url).hostname);
  if (target.error) return { ok: false, error: `ntfy : ${target.error}` };
  if (!target.lookup) return { ok: false, error: 'ntfy injoignable (adresse introuvable)' };
  try {
    const headers = {
      'Content-Type': 'text/plain; charset=utf-8',
      'User-Agent': 'CometSSH',
      Title: String(title || 'CometSSH').replace(/[\r\n]/g, ' '),
      Priority: priority >= 8 ? 'high' : 'default',
    };
    if (tok) headers.Authorization = `Bearer ${tok}`;
    const r = await postHttps(url, headers, String(message || ''), target.lookup, 10000);
    if (r.status >= 200 && r.status < 300) return { ok: true };
    if (r.status >= 300 && r.status < 400) return { ok: false, error: 'ntfy a répondu par une redirection, refusée par sécurité' };
    if (r.status === 401 || r.status === 403) return { ok: false, error: 'accès refusé par ntfy : vérifiez le jeton Bearer' };
    return { ok: false, error: `ntfy a répondu ${r.status}` };
  } catch (e) {
    const code = e.code || e.cause?.code, msg = e.cause?.message || e.message;
    const why = e.name === 'TimeoutError' ? 'délai dépassé' : code === 'ENOTFOUND' ? 'adresse introuvable'
      : code === 'ECONNREFUSED' ? 'connexion refusée' : msg;
    return { ok: false, error: `ntfy injoignable (${why})` };
  }
}

// Envoie un message via Webhook Discord (HTTPS obligatoire).
async function discord({ title, message, priority = 5 }, url = discordUrl()) {
  if (!url) return { ok: false, error: 'Discord n’est pas configuré' };
  if (!isHttps(url)) return { ok: false, error: 'Le webhook Discord doit être en HTTPS (https://)' };
  const target = await resolveNotifyTarget(new URL(url).hostname);
  if (target.error) return { ok: false, error: `Discord : ${target.error}` };
  if (!target.lookup) return { ok: false, error: 'Discord injoignable (adresse introuvable)' };
  try {
    const color = priority >= 8 ? 0xef4444 : 0x3b82f6;
    const payload = JSON.stringify({ embeds: [{ title: title || 'CometSSH', description: String(message || '').slice(0, 4000), color }] });
    const r = await postHttps(url, { 'Content-Type': 'application/json', 'User-Agent': 'CometSSH' }, payload, target.lookup, 10000);
    if (r.status >= 200 && r.status < 300) return { ok: true };
    if (r.status >= 300 && r.status < 400) return { ok: false, error: 'Discord a répondu par une redirection, refusée par sécurité' };
    if (r.status === 401 || r.status === 403 || r.status === 404) return { ok: false, error: 'URL de webhook Discord invalide ou révoquée' };
    return { ok: false, error: `Discord a répondu ${r.status}` };
  } catch (e) {
    const code = e.code || e.cause?.code, msg = e.cause?.message || e.message;
    const why = e.name === 'TimeoutError' ? 'délai dépassé' : code === 'ENOTFOUND' ? 'adresse introuvable'
      : code === 'ECONNREFUSED' ? 'connexion refusée' : msg;
    return { ok: false, error: `Discord injoignable (${why})` };
  }
}

const CHANNELS = [
  { id: 'gotify', label: 'Gotify', on: gotifyActive, send: msg => gotify(msg) },
  { id: 'email', label: 'e-mail', on: emailActive, send: msg => mail(msg) },
  { id: 'ntfy', label: 'ntfy', on: ntfyActive, send: msg => ntfy(msg) },
  { id: 'discord', label: 'Discord', on: discordActive, send: msg => discord(msg) },
];

// Envoi d'une alerte sur chaque canal actif, si l'évènement est activé. Un échec est noté au journal, au plus une fois par heure et par canal.
const lastFail = {};
async function alert(event, msg) {
  if (!events()[event]) return;
  await Promise.all(CHANNELS.filter(c => c.on()).map(async c => {
    const r = await c.send(msg);
    if (!r.ok && Date.now() - (lastFail[c.id] || 0) > 3600e3) { lastFail[c.id] = Date.now(); record('notification non envoyée', `${c.label} : ${r.error}`); }
  }));
}

/* ---------- Réglages ---------- */
function setConfig({ enabled, url, token: tok, events: ev, email: em, ntfy: nf, discord: dc }) {
  const cur = db.notify || { enabled: false, url: '', events: { ...DEFAULT_EVENTS } };
  const next = { ...cur, events: { ...DEFAULT_EVENTS, ...cur.events } };
  if (url !== undefined) next.url = url;
  if (tok !== undefined) next.secret = tok ? seal({ token: tok }) : undefined;
  if (enabled !== undefined) next.enabled = enabled;
  if (ev) for (const k of EVENTS) if (typeof ev[k] === 'boolean') next.events[k] = ev[k];
  if (!next.secret) delete next.secret;
  if (em) {
    const e = { enabled: false, host: '', port: 587, security: 'auto', user: '', from: '', to: [], ...cur.email };
    for (const k of ['enabled', 'host', 'port', 'security', 'user', 'from', 'to']) if (em[k] !== undefined) e[k] = em[k];
    if (em.password !== undefined) e.secret = em.password ? seal({ password: em.password }) : undefined;
    if (!e.user) delete e.secret;               // sans identifiant, pas de mot de passe gardé
    if (!e.secret) delete e.secret;
    next.email = e;
  }
  if (nf) {
    const n = { enabled: false, url: '', ...cur.ntfy };
    if (nf.url !== undefined) n.url = nf.url;
    if (nf.enabled !== undefined) n.enabled = nf.enabled;
    if (nf.token !== undefined) n.secret = nf.token ? seal({ token: nf.token }) : undefined;
    if (!n.secret) delete n.secret;
    next.ntfy = n;
  }
  if (dc) {
    const d = { enabled: false, ...cur.discord };
    if (dc.url !== undefined) {
      d.secret = dc.url ? seal({ url: dc.url }) : undefined;
      delete d.url;
    } else if (d.url && !d.secret) {
      d.secret = seal({ url: d.url });
      delete d.url;
    }
    if (dc.enabled !== undefined) d.enabled = dc.enabled;
    if (!d.secret) delete d.secret;
    next.discord = d;
  }
  db.notify = next;
}

module.exports = { EVENTS, SECURITY, config, events, token, email, mailPassword, ntfyCfg, ntfyToken, discordCfg, discordUrl,
  active, gotifyActive, emailActive, ntfyActive, discordActive,
  cleanUrl, isHttps, NOT_HTTPS, validToken, validHost, validAddress, addressList, gotify, mail, ntfy, discord, alert, setConfig };
