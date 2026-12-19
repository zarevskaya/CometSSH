'use strict';
// Qui parle (IP réelle, HTTPS, bon domaine, bonne origine) et vers où CometSSH a le droit de se connecter.
const net = require('net'), dns = require('dns').promises;
const { ipFamily } = require('./util');
const { DOMAIN, PROXY_ALL, PROXIES, ALLOW, DENY, allowNames } = require('./config');

const cleanAddr = ip => String(ip || '').trim().replace(/^::ffff:/i, '');
const directIp = req => cleanAddr(req.socket.remoteAddress);
const fromProxy = req => {
  if (PROXY_ALL) return true;
  const ip = directIp(req);
  return !!PROXIES && !!ip && PROXIES.check(ip, ipFamily(ip));
};
const clientIp = req => {
  if (!fromProxy(req)) return directIp(req);
  const hops = String(req.headers['x-forwarded-for'] || '').split(',').map(cleanAddr).filter(Boolean);
  const last = hops.at(-1);
  return last && net.isIP(last) ? last : directIp(req);   // la dernière entrée valide est celle ajoutée par notre proxy
};
const hostOf = req => String(req.headers.host || '').toLowerCase();
const onDomain = req => !!DOMAIN && (hostOf(req) === DOMAIN || hostOf(req) === DOMAIN + ':443');
const isHttps = req => onDomain(req) || !!req.socket.encrypted
  || (fromProxy(req) && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');

// Avec DOMAIN, seul ce nom est servi. Bloque le « DNS rebinding » : un site piégé dont le nom pointe vers
// l'IP du NAS ne peut pas parler à CometSSH, puisque son nom n'est pas le bon.
const hostAllowed = req => !DOMAIN || onDomain(req);

// L'origine annoncée par le navigateur doit être la nôtre. Sans en-tête Origin (anciens navigateurs, outils),
// on s'appuie sur Sec-Fetch-Site quand il est présent.
const normHost = (h, https) => String(h || '').toLowerCase().replace(https ? /:443$/ : /:80$/, '');
function sameOrigin(req) {
  const o = req.headers.origin;
  if (o) {
    try {
      const u = new URL(o);
      if (DOMAIN && u.protocol !== 'https:') return false;
      return u.host === normHost(req.headers.host, u.protocol === 'https:');
    } catch { return false; }
  }
  const site = req.headers['sec-fetch-site'];
  return !site || site === 'same-origin' || site === 'none';
}

/* Reverse proxy : CometSSH peut-il se fier à l'adresse des visiteurs (blocage après 5 échecs, journal) ?
   Diagnostic fait sur la requête en cours, affiché dans Paramètres › Sécurité et au tableau de bord.
     bad  : TRUST_PROXY=1 et cette requête n'est pas passée par un proxy → n'importe qui peut annoncer une fausse adresse
     warn : TRUST_PROXY=1 (sûr seulement si CometSSH n'est joignable que par le proxy),
            ou un proxy est utilisé sans être reconnu (tous les visiteurs ont son adresse : 5 échecs bloquent tout le monde)
     ok   : sinon */
function proxyStatus(req) {
  const forwarded = !!req.headers['x-forwarded-for'], direct = directIp(req);
  const mode = PROXY_ALL ? 'all' : PROXIES ? 'list' : 'none';
  if (mode === 'all' && !forwarded) return { mode, level: 'bad', direct,
    text: 'TRUST_PROXY=1, et vous êtes connecté sans passer par le reverse proxy : CometSSH est donc joignable en direct. Quelqu’un sur ce réseau peut alors annoncer une fausse adresse à chaque essai et contourner le blocage après 5 échecs.' };
  if (mode === 'all') return { mode, level: 'warn', direct,
    text: 'TRUST_PROXY=1 : CometSSH croit l’adresse annoncée par n’importe quelle connexion. C’est sûr seulement s’il n’est joignable que par le reverse proxy (BIND=127.0.0.1 dans .env). Plus sûr : indiquer l’adresse du proxy, ex. TRUST_PROXY=' + direct + '.' };
  if (forwarded && !fromProxy(req)) {
    // Proxy dans un autre réseau Docker (172.16–31.x) : son adresse change à chaque redémarrage, on propose la plage du réseau.
    const docker = /^(172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+$/.exec(direct), line = docker ? `${docker[1]}.0.0/16` : direct;
    return { mode, level: 'warn', direct,
      text: `Un reverse proxy (${direct}) semble utilisé, mais CometSSH ne le reconnaît pas : tous les visiteurs ont son adresse, et 5 échecs de n’importe qui bloquent tout le monde, vous compris. Ajoutez TRUST_PROXY=${line} dans .env${docker ? ' (le réseau Docker du proxy : son adresse peut changer à chaque redémarrage). Ou placez le proxy sur le réseau Docker de CometSSH et faites-lui viser http://cometssh:3000' : ''}.` };
  }
  return { mode, level: 'ok', direct, via: forwarded && fromProxy(req) };
}

const refusedHooks = [];
const onRefused = fn => refusedHooks.push(fn);
const refuse = (shown, msg) => { for (const fn of refusedHooks) fn(shown); return new Error(msg); };
const nameAllowed = name => allowNames.some(p => p.startsWith('*.') ? name.endsWith(p.slice(1)) : name === p);
/* Adresses internes : un nom autorisé par SSH_ALLOW (ex. *.mondomaine.fr) peut pointer vers Internet, mais une adresse
   interne doit en plus être dans SSH_ALLOW. Sinon il suffirait d'un sous-domaine pointant vers 192.168.1.1 pour viser le
   réseau local que SSH_ALLOW devait fermer (M1 de l'audit). */
const INTERNAL = new net.BlockList();
for (const [a, p] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10]]) INTERNAL.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::1', 128], ['fc00::', 7]]) INTERNAL.addSubnet(a, p, 'ipv6');
const listed = ip => ALLOW.check(ip, ipFamily(ip));
const allowedIp = (name, ip) => !ALLOW || listed(ip) || (nameAllowed(name) && !INTERNAL.check(ip, ipFamily(ip)));
// Résout l'adresse et renvoie l'IP à laquelle se connecter. On se connecte à cette IP-là, pas au nom :
// un DNS piégé ne peut pas répondre une autre adresse entre la vérification et la connexion.
async function resolveTarget(address) {
  const name = address.replace(/^\[|\]$/g, '').toLowerCase();
  const ips = net.isIP(name) ? [name] : (await dns.lookup(name, { all: true }).catch(() => {
    throw new Error(`Adresse introuvable : ${address}`);
  })).map(a => a.address.replace(/^::ffff:/, ''));
  const shown = `${address}${ips[0] !== name ? ` (${ips[0]})` : ''}`;
  const usable = ips.filter(ip => !DENY.check(ip, ipFamily(ip)));
  if (!usable.length) throw refuse(shown, `Serveur non autorisé : ${shown} est une adresse réservée (lien local, multidiffusion…)`);
  const ok = usable.filter(ip => allowedIp(name, ip));
  if (!ok.length) throw refuse(shown, nameAllowed(name)
    ? `Serveur non autorisé : ${address} est dans SSH_ALLOW, mais pointe vers une adresse interne (${usable[0]}). Si c’est voulu, ajoutez cette adresse ou sa plage à SSH_ALLOW dans le fichier .env`
    : `Serveur non autorisé : ${shown} n’est pas dans la liste SSH_ALLOW du fichier .env`);
  return ok[0];
}

/* Notifications (Gotify, serveur d'e-mails) : jamais vers une adresse réservée (lien local dont les métadonnées cloud
   169.254.169.254, multidiffusion…), comme pour SSH (F7 de l'audit). Résout le nom une seule fois et renvoie un « lookup »
   épinglé sur les IP vérifiées : un DNS piégé ne peut pas renvoyer une adresse réservée entre le contrôle et la connexion. */
function pinnedLookup(addrs) {
  return (_host, opts, cb) => {
    if (typeof opts === 'function') { cb = opts; opts = {}; }
    if (opts?.all) return process.nextTick(cb, null, addrs);
    const pick = (opts?.family ? addrs.find(a => a.family === opts.family) : null) || addrs[0];
    process.nextTick(cb, null, pick.address, pick.family);
  };
}
async function resolveNotifyTarget(host) {
  const name = String(host || '').replace(/^\[|\]$/g, '').toLowerCase();
  const fam = net.isIP(name);
  let addrs;
  if (fam) {
    addrs = [{ address: cleanAddr(name), family: net.isIP(cleanAddr(name)) || fam }];
  } else {
    try {
      const list = await dns.lookup(name, { all: true });
      addrs = list.map(a => { const ip = cleanAddr(a.address); return { address: ip, family: net.isIP(ip) || a.family }; });
    } catch (e) { return { error: null, code: e.code || 'ENOTFOUND' }; }
  }
  if (!addrs.length) return { error: null, code: 'ENOTFOUND' };
  const bad = addrs.find(a => DENY.check(a.address, ipFamily(a.address)));
  if (bad) return { error: `adresse réservée (${bad.address} : lien local, métadonnées cloud…), refusée par sécurité` };
  return { addrs, lookup: pinnedLookup(addrs) };
}
async function reservedTarget(host) {
  const r = await resolveNotifyTarget(host);
  return r.error || null;
}

module.exports = { reservedTarget, resolveNotifyTarget, clientIp, isHttps, onDomain, hostAllowed, sameOrigin, resolveTarget, onRefused, proxyStatus };
