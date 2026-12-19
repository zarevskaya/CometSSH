'use strict';
/* Sessions web : cookie, durée maximale et inactivité, blocage après échecs, ménage régulier.
   Quand une session se termine, les modules abonnés via onEnd() ferment ce qui en dépend (terminaux, SFTP). */
const crypto = require('crypto');
const { sha } = require('./util');
const { db, record } = require('./store');
const { isHttps } = require('./net');

const sessions = new Map();      // sid → { at, seen }
const info = new Map();          // sid → { ip, ua, at } (affichage des sessions actives)
const fails = new Map();         // ip  → { n, until }
const sessionFails = new Map();  // sid → { n, until } (échecs de confirmation sur une session)
const FAILS_MAX = 10000;
const pendingTotp = new Map();   // sid → { secret, until } pendant l'activation de la 2FA
const endHooks = [];

/* Durée des sessions : maximale (depuis la connexion) et inactivité (sans action de l'utilisateur).
   Réglables dans Paramètres › Sécurité ; s'appliquent aussi aux sessions déjà ouvertes. */
const IDLE_CHOICES = [15, 30, 60, 240, 0], MAX_CHOICES = [8, 12, 24, 168];
const policy = () => ({ idle: db.settings.idle ?? 30, maxHours: db.settings.maxHours ?? 12 });
const sessionEnd = s => s.at + policy().maxHours * 36e5;
// Pourquoi une session n'est plus valable (null si elle l'est).
function expired(s, now = Date.now()) {
  if (!s) return 'absente';
  const { idle } = policy();
  if (now >= sessionEnd(s)) return 'Session expirée : reconnectez-vous';
  if (idle && now - s.seen >= idle * 6e4) return 'Session fermée après inactivité';
  return null;
}

// En HTTPS, le préfixe __Host- garantit un cookie limité à ce site exact (ni sous-domaine, ni HTTP).
// Le nom dépend du mode : seul le cookie de ce mode est lu. Après l'ajout de DOMAIN, l'ancien « sid » (HTTP) reste dans
// le navigateur ; s'il était lu, il passerait avant le nouveau et renverrait sans cesse à la connexion. Il est donc ignoré et effacé.
const cookieName = req => isHttps(req) ? '__Host-sid' : 'sid';
const STALE_SID = 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0';
const cookie = (req, value, maxAge) => {
  const own = `${cookieName(req)}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;
  return isHttps(req) && /(?:^|;\s*)sid=/.test(req.headers.cookie || '') ? [own, STALE_SID] : own;
};
const clearCookie = req => cookie(req, '', 0);
// En HTTPS : seulement __Host-sid. Sinon : sid, puis __Host-sid (un proxy peut omettre X-Forwarded-Proto sur une requête ;
// le navigateur n'envoie un cookie __Host- que sur une connexion chiffrée, il reste donc fiable).
const token = req => {
  const jar = new Map();
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('='), k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (i > 0 && !jar.has(k) && /^[a-f0-9]{64}$/.test(v)) jar.set(k, v);
  }
  return isHttps(req) ? jar.get('__Host-sid') : jar.get('sid') ?? jar.get('__Host-sid');
};
const authed = req => !expired(sessions.get(token(req)));
const touch = sid => {
  const s = sessions.get(sid);
  if (!s || expired(s)) return false;
  s.seen = Date.now();
  return true;
};
const publicSid = sid => sha(sid).toString('hex').slice(0, 16);

// Ouvre une session ; renvoie l'en-tête Set-Cookie.
function start(req, ip) {
  const sid = crypto.randomBytes(32).toString('hex'), now = Date.now();
  fails.delete(ip);
  sessions.set(sid, { at: now, seen: now });
  info.set(sid, { ip, ua: String(req.headers['user-agent'] || '').slice(0, 300), at: now });
  return cookie(req, sid, policy().maxHours * 3600);
}
const onEnd = fn => endHooks.push(fn);
/* Connexions d'essai vers une adresse choisie (tester la connexion, vérifier l'empreinte, installer la clé) : 20 par minute et
   par session. Assez pour un humain ; trop peu pour balayer le réseau et en déduire les machines et ports ouverts (M1 de l'audit). */
const PROBE_MAX = 20, PROBE_WINDOW = 60e3, probes = new Map();
const TOO_MANY_PROBES = { error: 'Trop de tests de connexion à la suite : patientez une minute avant de réessayer.' };
function probeAllowed(sid) {
  const now = Date.now(), list = (probes.get(sid) || []).filter(t => now - t < PROBE_WINDOW);
  if (list.length >= PROBE_MAX) { probes.set(sid, list); return false; }
  list.push(now); probes.set(sid, list); return true;
}

function end(sid, why = '') {
  for (const fn of endHooks) fn(sid, why);
  sessions.delete(sid); info.delete(sid); pendingTotp.delete(sid); probes.delete(sid); sessionFails.delete(sid);
}
// Ferme toutes les sessions sauf « keep » ; renvoie le nombre fermé.
function endOthers(keep) {
  let n = 0;
  for (const sid of [...sessions.keys()]) if (sid !== keep) { end(sid); n++; }
  return n;
}
function endByPublicId(id, keep) {
  let n = 0;
  for (const sid of [...sessions.keys()]) if (sid !== keep && publicSid(sid) === id) { end(sid); n++; }
  return n;
}
function list(current) {
  return [...sessions].filter(([, s]) => !expired(s)).map(([sid, s]) => ({
    id: publicSid(sid), current: sid === current, ...(info.get(sid) || {}), seen: s.seen, ends: sessionEnd(s),
  })).sort((x, y) => y.current - x.current || y.at - x.at);
}

/* Blocage : 5 échecs en 15 minutes par IP.
   limited() + failed() : pour une vérification instantanée (rien n'est attendu entre les deux).
   attempt() + failed() / succeeded() : pour une vérification qui prend du temps (mot de passe : scrypt). L'essai est
   compté DÈS SON ARRIVÉE, avant la vérification : des essais envoyés en même temps ne passent pas entre les gouttes
   (faille #2 de l'audit). Un essai réussi est rendu. */
const blockedIn = (map, k) => { const f = map.get(k); return !!f && f.until > Date.now() && f.n >= 5; };
function count1In(map, k) {
  const now = Date.now();
  let f = map.get(k);
  if (!f || f.until < now) {
    if (!f && map.size >= FAILS_MAX) {
      for (const [key, v] of map) if (v.until < now || v.n <= 0) map.delete(key);
      if (map.size >= FAILS_MAX) {
        const drop = [...map].find(([, v]) => v.n < 5)?.[0] ?? map.keys().next().value;
        if (drop !== undefined) map.delete(drop);
      }
    }
    f = { n: 0, until: now + 9e5 };
  }
  f.n++; map.set(k, f);
  return f;
}
function release1In(map, k) {
  const f = map.get(k);
  if (!f) return;
  if (f.n > 0) f.n--;
  if (f.n <= 0) map.delete(k);
}
function limiter(ip, sid = null) {
  let reserved = false;
  const isLimited = () => blockedIn(fails, ip) || (!!sid && blockedIn(sessionFails, sid));
  return {
    limited: isLimited,
    attempt: () => {
      if (isLimited()) return false;
      count1In(fails, ip);
      if (sid) count1In(sessionFails, sid);
      reserved = true;
      return true;
    },
    failed: () => {
      const f = reserved ? fails.get(ip) : count1In(fails, ip);
      if (!reserved && sid) count1In(sessionFails, sid);
      reserved = false;
      if (f && f.n >= 5 && !f.logged) { f.logged = true; record('adresse bloquée', '15 minutes', ip); }
    },
    succeeded: () => {
      if (reserved) {
        release1In(fails, ip);
        if (sid) release1In(sessionFails, sid);
      }
      reserved = false;
    },
  };
}
const blocked = () => [...fails].filter(([, f]) => f.n >= 5 && f.until > Date.now()).map(([ip, f]) => ({ ip, until: f.until }));
const count = () => [...sessions.values()].filter(s => !expired(s)).length;

// Ménage régulier : sessions expirées (et leurs terminaux), compteurs d'échecs et activations 2FA périmés.
setInterval(() => {
  const now = Date.now();
  for (const [sid, s] of sessions) { const why = expired(s, now); if (why) end(sid, why); }
  for (const [ip, f] of fails) if (f.until < now || f.n <= 0) fails.delete(ip);
  for (const [sid, f] of sessionFails) if (f.until < now || f.n <= 0) sessionFails.delete(sid);
  for (const [sid, p] of pendingTotp) if (p.until < now) pendingTotp.delete(sid);
}, 20000).unref();

module.exports = {
  probeAllowed, TOO_MANY_PROBES,
  IDLE_CHOICES, MAX_CHOICES, policy, sessionEnd, get: sid => sessions.get(sid),
  token, authed, touch, start, end, endOthers, endByPublicId, onEnd, list, clearCookie, limiter, pendingTotp, blocked, count,
};
