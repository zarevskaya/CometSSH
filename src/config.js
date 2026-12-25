'use strict';
/* Configuration lue dans l'environnement (fichier .env). Toute valeur invalide arrête le démarrage avec
   un message explicite : mieux vaut ne pas démarrer que démarrer avec une sécurité différente de celle voulue. */
const { fatal, words, cidrList, containerSubnets } = require('./util');
const fs = require('fs'), os = require('os');
const { checkDomain, checkAllow, checkProxy, PROXY_ALL_WORDS, PROXY_NONE_WORDS } = require('./envcheck');

const env = process.env;
const APP_PASSWORD = env.APP_PASSWORD || '';
const MASTER_KEY = env.MASTER_KEY || '';
const SSH_ALLOW = env.SSH_ALLOW || '';
const proxySetting = (env.TRUST_PROXY || '').trim().toLowerCase();

// DOMAIN=ssh.mondomaine.fr : servi en HTTPS par un reverse proxy. Seul ce nom est accepté.
const domainCheck = checkDomain(env.DOMAIN);
if (domainCheck.error) fatal(domainCheck.error);
const DOMAIN = domainCheck.value;

// Proxys de confiance : seuls eux peuvent annoncer l'IP du visiteur (X-Forwarded-For) et le HTTPS.
//   vide   → aucun, ou, si DOMAIN est défini : le serveur lui-même et le réseau Docker de CometSSH (voir ci-dessous)
//   1      → tous (CometSSH n'est joignable que par le proxy)
//   plages → ex. 172.18.0.0/16
/* Reconnaissance automatique, au plus juste (M3 de l'audit) : 127.0.0.1 et ::1, plus le réseau Docker de CometSSH lui-même
   (un proxy qui vise 127.0.0.1:3077 arrive par sa passerelle ; un proxy sur un réseau Docker commun, par son adresse).
   Plus toute la plage 172.16.0.0/12 : n'importe quel autre conteneur du serveur, ou une machine du réseau en 172.x, aurait
   pu annoncer une fausse adresse. Un proxy ailleurs n'est pas reconnu : Paramètres › Sécurité le signale et donne la ligne
   TRUST_PROXY=… à ajouter. */
const PROXY_AUTO = ['127.0.0.0/8', '::1',
  ...containerSubnets(os.networkInterfaces(), fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv'))];
const proxyCheck = checkProxy(proxySetting);
if (proxyCheck.error) fatal(proxyCheck.error);
const PROXY_ALL = PROXY_ALL_WORDS.includes(proxySetting);
const PROXY_NONE = PROXY_NONE_WORDS.includes(proxySetting);
const proxyRanges = PROXY_ALL || PROXY_NONE ? [] : proxySetting ? words(proxySetting) : DOMAIN ? PROXY_AUTO : [];

// SSH_ALLOW : machines que CometSSH a le droit de joindre (plages IP et noms, « *.mondomaine.fr » accepté).
const allowCheck = checkAllow(SSH_ALLOW);
if (allowCheck.error) fatal(allowCheck.error);
const allowNames = allowCheck.names, allowIps = allowCheck.ips;

let PROXIES = null, ALLOW = null, DENY = null;
try {
  PROXIES = proxyRanges.length ? cidrList(proxyRanges, 'TRUST_PROXY') : null;
  ALLOW = SSH_ALLOW.trim() ? cidrList(allowIps, 'SSH_ALLOW') : null;
  // Toujours refusées : lien local (dont les métadonnées cloud 169.254.169.254 et fd00:ec2::254), multidiffusion, adresses « nulles ».
  DENY = cidrList(['0.0.0.0/8', '169.254.0.0/16', '224.0.0.0/4', '255.255.255.255', 'fe80::/10', 'ff00::/8', 'fd00:ec2::254', '::'], 'interne');
} catch (e) { fatal(e.message); }

if (MASTER_KEY.length < 32) fatal('MASTER_KEY (32 caractères minimum) requise');
/* Clé trop simple (moins de 10 caractères différents : « aaaa… », « abcdabcd… ») : signalée, mais CometSSH démarre (F4 de
   l'audit). La changer rendrait illisibles les identifiants déjà chiffrés avec elle. Une clé tirée au hasard
   (openssl rand -hex 32) a toujours bien plus de caractères différents. */
const WEAK_KEY = new Set(MASTER_KEY).size < 10;
if (APP_PASSWORD && APP_PASSWORD.length < 12) fatal('APP_PASSWORD doit faire au moins 12 caractères');

// Passerelle IronRDP optionnelle (Devolutions Gateway, ex. http://rdp-gateway:7171). Vide = désactivé (0 ressource).
const RDP_GATEWAY_URL = (env.RDP_GATEWAY_URL || '').trim().replace(/\/+$/, '');
const RDP_GATEWAY_USER = (env.RDP_GATEWAY_USER || '').trim();
const RDP_GATEWAY_PASS = env.RDP_GATEWAY_PASS || '';
if (RDP_GATEWAY_URL && !/^https?:\/\/.+/.test(RDP_GATEWAY_URL)) {
  fatal('RDP_GATEWAY_URL invalide (doit commencer par http:// ou https://)');
}

module.exports = {
  APP_PASSWORD, MASTER_KEY, WEAK_KEY, DOMAIN,
  PROXY_ALL, PROXIES, proxyRanges,
  ALLOW, DENY, allowNames,
  allowList: SSH_ALLOW.trim() ? words(SSH_ALLOW) : null,
  proxySetting: env.TRUST_PROXY || '', allowSetting: SSH_ALLOW,
  RDP_GATEWAY_URL, RDP_GATEWAY_USER, RDP_GATEWAY_PASS,
};
