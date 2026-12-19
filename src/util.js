'use strict';
// Petits outils sans dépendance, partagés par tous les modules.
const crypto = require('crypto'), net = require('net');

const sha = s => crypto.createHash('sha256').update(s).digest();
const sameSecret = (a, b) => crypto.timingSafeEqual(sha(String(a)), sha(String(b)));   // comparaison à temps constant

// Erreur de configuration : message clair puis arrêt (Docker affiche le message dans les journaux).
const fatal = msg => { console.error(msg); process.exit(1); };

// « a, b ; c » → ['a', 'b', 'c']
const words = s => String(s || '').split(/[\s,;]+/).map(x => x.trim()).filter(Boolean);

// Plages d'adresses écrites « 192.168.1.0/24, 10.0.0.5, fd00::/8 ». Renvoie un net.BlockList, ou lève une erreur lisible.
function cidrList(items, label) {
  const list = new net.BlockList();
  for (const item of items) {
    const [ip, bits] = item.split('/'), v = net.isIP(ip);
    if (!v || (bits !== undefined && !(/^\d+$/.test(bits) && +bits <= (v === 4 ? 32 : 128))))
      throw new Error(`${label} : « ${item} » n'est pas une adresse IP ni une plage (ex. 192.168.1.0/24)`);
    list.addSubnet(ip, bits === undefined ? (v === 4 ? 32 : 128) : +bits, v === 4 ? 'ipv4' : 'ipv6');
  }
  return list;
}
const ipFamily = ip => net.isIP(ip) === 6 ? 'ipv6' : 'ipv4';

/* Réseau(x) Docker du conteneur lui-même, quelle que soit leur plage (Docker passe en 192.168.x quand les 172.x sont prises).
   Un proxy du même serveur qui vise 127.0.0.1:3077 arrive par la passerelle de ce réseau. Par prudence, rien n'est déduit
   hors conteneur, ni en réseau « host » (le conteneur verrait alors les interfaces de l'hôte, donc tout le réseau local). */
const PRIVATE4 = (() => { const l = new net.BlockList(); l.addSubnet('10.0.0.0', 8); l.addSubnet('172.16.0.0', 12); l.addSubnet('192.168.0.0', 16); return l; })();
function containerSubnets(ifaces, inContainer) {
  if (!inContainer) return [];
  const names = Object.keys(ifaces).filter(n => n !== 'lo');
  if (!names.length || names.some(n => !/^eth\d+$/.test(n))) return [];
  const out = new Set();
  for (const n of names) for (const a of ifaces[n] || []) {
    if (a.internal || a.family !== 'IPv4' && a.family !== 4 || !a.cidr) continue;
    const bits = +a.cidr.split('/')[1];
    if (!(bits >= 16 && bits <= 30) || !PRIVATE4.check(a.address, 'ipv4')) continue;
    const n32 = a.address.split('.').reduce((x, o) => (x << 8 | +o) >>> 0, 0) & (bits ? (~0 << (32 - bits)) >>> 0 : 0);
    out.add([n32 >>> 24, n32 >>> 16 & 255, n32 >>> 8 & 255, n32 & 255].join('.') + '/' + bits);
  }
  return [...out];
}

// Chaîne non vide d'au plus « max » caractères (espaces retirés), sinon null.
const str = (v, max) => typeof v === 'string' && v.trim().length <= max ? v.trim() : null;
const validPath = p => typeof p === 'string' && p.length > 0 && p.length <= 4096 && !p.includes('\0');
/* Dossier où ouvrir un terminal : aucun caractère de contrôle (Ctrl-U, Entrée, Échap…, C0, DEL et C1). Un nom de dossier
   vient du serveur distant, donc de n'importe quel utilisateur de ce serveur : il ne doit rien pouvoir commander. */
const CONTROL = /[\x00-\x1f\x7f-\x9f]/;
const validCwd = p => validPath(p) && !CONTROL.test(p);
const validName = n => validPath(n) && n.length <= 255 && !n.includes('/') && n !== '.' && n !== '..';

// Échappement shell : tout argument passe entre apostrophes.
const sq = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

// Règles partagées (mêmes valeurs côté interface).
const RULES = {
  username: /^[\w.@-]{2,32}$/,
  usernameHelp: 'Identifiant : 2 à 32 caractères (lettres, chiffres, . _ - @)',
  passwordMin: 12,
  passwordMax: 256,
};
const validPassword = pw => typeof pw === 'string' && pw.length >= RULES.passwordMin && pw.length <= RULES.passwordMax;

// Identifiant de serveur : toujours un UUID (crypto.randomUUID). Jamais « __proto__ » ou autre nom spécial (F1 de l'audit).
const validId = id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
module.exports = { validId, containerSubnets, sha, sameSecret, fatal, words, cidrList, ipFamily, str, validPath, validCwd, validName, sq, RULES, validPassword };
