'use strict';
/* Horaire de la sauvegarde automatique, choisi par l'utilisateur (rien n'est imposé) :
     every : 'day' (chaque jour à « at »), 'week' (chaque semaine, le jour « day » à « at »), 'hours' (toutes les « hours » heures)
     at    : 'HH:MM', heure locale du fuseau « tz » (celui du navigateur qui a fait le réglage : le conteneur, lui, est en UTC)
     day   : 1 = lundi … 7 = dimanche ; keep : nombre de fichiers gardés.
   État : { slot (jour déjà sauvegardé, 'AAAA-MM-JJ'), at (dernier essai, ms), ok }. Aucune dépendance : testé seul. */
const EVERY = ['day', 'week', 'hours'], HOURS = [1, 2, 3, 4, 6, 8, 12], KEEP_MAX = 90;
const RETRY = 3600e3;                                        // après un échec : nouvel essai une heure plus tard
const AT_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const validTz = tz => { try { return typeof tz === 'string' && !!new Intl.DateTimeFormat('fr', { timeZone: tz }).format(0); } catch { return false; } };

function check(c) {
  if (!c || typeof c !== 'object') return { error: 'Réglages invalides' };
  if (!EVERY.includes(c.every)) return { error: 'Fréquence invalide', field: 'every' };
  if (!AT_RE.test(String(c.at))) return { error: 'Heure invalide : par exemple 03:00', field: 'at' };
  if (!Number.isInteger(c.day) || c.day < 1 || c.day > 7) return { error: 'Jour invalide', field: 'day' };
  if (!HOURS.includes(c.hours)) return { error: 'Intervalle invalide', field: 'hours' };
  if (!Number.isInteger(c.keep) || c.keep < 1 || c.keep > KEEP_MAX) return { error: `Nombre de fichiers gardés : de 1 à ${KEEP_MAX}`, field: 'keep' };
  if (!validTz(c.tz)) return { error: 'Fuseau horaire inconnu', field: 'tz' };
  return { value: { every: c.every, at: c.at, day: c.day, hours: c.hours, keep: c.keep, tz: c.tz } };
}

// Date, jour de la semaine (1 = lundi) et minute du jour, dans le fuseau tz.
const fmt = new Map();
function local(ms, tz) {
  if (!fmt.has(tz)) fmt.set(tz, new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  const p = Object.fromEntries(fmt.get(tz).formatToParts(ms).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, wd: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday) + 1, min: +p.hour * 60 + +p.minute, hm: `${p.hour}${p.minute}` };
}
const minutes = at => { const [h, m] = at.split(':'); return +h * 60 + +m; };

// Faut-il sauvegarder à l'instant « now » ? Renvoie { slot } ou null.
function due(c, st = {}, now = Date.now()) {
  if (st.ok === false && st.at && now - st.at < RETRY) return null;
  if (c.every === 'hours') return !st.at || now - st.at >= c.hours * 3600e3 || st.ok === false ? { slot: null } : null;
  const p = local(now, c.tz);
  if (st.slot === p.date) return null;
  if (c.every === 'week') {
    // CometSSH arrêté le jour prévu : rattrapée dès que possible plutôt que d'attendre une semaine de plus.
    if (st.at && now - st.at > 7 * 86400e3 + 3600e3) return { slot: p.date };
    if (p.wd !== c.day) return null;
  }
  return p.min >= minutes(c.at) ? { slot: p.date } : null;
}

// Prochaine sauvegarde prévue (ms), pour l'affichage : cherchée minute par minute sur 8 jours au plus.
function next(c, st = {}, now = Date.now()) {
  if (c.every === 'hours') return st.at ? Math.max(now, st.at + (st.ok === false ? RETRY : c.hours * 3600e3)) : now;
  const start = Math.ceil(now / 60e3) * 60e3;
  for (let t = start; t < now + 8 * 86400e3; t += 60e3) if (due(c, st, t)) return t;
  return null;
}

module.exports = { EVERY, HOURS, KEEP_MAX, check, due, next, local, validTz };
