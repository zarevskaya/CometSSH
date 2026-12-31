'use strict';
/* Point d'entrée : serveur HTTP, chaîne de vérifications commune à toutes les requêtes, routes, arrêt.
   Pour ajouter une fonction : une route dans src/routes/ (ou un nouveau fichier ajouté à ROUTES). */
const http = require('http');
const config = require('./config');
const { clientIp, isHttps, hostAllowed, sameOrigin } = require('./net');
const { flushLog } = require('./store');
const sessions = require('./sessions');
const { serveAsset } = require('./assets');
const { createRouter } = require('./router');
const terminal = require('./terminal');
const rdpgw = require('./rdpgw');
const vncgw = require('./vncgw');
const leave = require('./leave');
const sftp = require('./sftp');

const router = createRouter();
const ROUTES = ['auth', 'account', 'hosts', 'files', 'settings', 'backup', 'stats', 'appkey', 'envfile', 'notify', 'autobackup', 'commands', 'wallpaper'];
for (const name of ROUTES) require('./routes/' + name)(router);

const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'",
    rdpgw.enabled() ? "script-src 'self' 'wasm-unsafe-eval' blob:" : "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    rdpgw.enabled() ? "connect-src 'self' ws: wss: blob: data:" : "connect-src 'self'",
    ...(rdpgw.enabled() ? ["worker-src 'self' blob:"] : []),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Origin-Agent-Cluster': '?1',
  'X-Robots-Tag': 'noindex, nofollow',
};
const BODY_MAX = 65536;

async function readJson(req, max = BODY_MAX) {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > max) return null; chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const server = http.createServer(async (req, res) => {
  const send = (code, body = {}, headers = {}) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  };
  let found = null;
  try {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const path = req.url.split('?')[0];
    if (path === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }   // contrôle de santé Docker

    // 1. Bon nom d'hôte (avec DOMAIN) ; sinon redirection vers l'adresse officielle.
    if (!hostAllowed(req)) {
      if ((req.method === 'GET' || req.method === 'HEAD') && !path.startsWith('/api/')) {
        res.writeHead(308, { Location: `https://${config.DOMAIN}${req.url.startsWith('/') ? req.url : '/'}` }); return res.end();
      }
      return send(421, { error: `Utilisez https://${config.DOMAIN}` });
    }
    if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');

    // 2. Fichiers de l'interface.
    if (serveAsset(req, res, path)) return;

    // 3. Toute requête qui modifie quelque chose doit venir de la page elle-même (protection CSRF en plus de SameSite).
    if (!['GET', 'HEAD'].includes(req.method) && !sameOrigin(req)) return send(403, { error: 'Origine refusée' });

    // 4. Route, session, corps de la requête.
    const sid = sessions.token(req);
    found = router.match(req.method, path);
    const loggedIn = sessions.authed(req);
    if (!found || (!found.route.public && !loggedIn)) {
      const anyCookie = sid || /(?:^|;\s*)(?:__Host-)?sid=/.test(req.headers.cookie || '');
      if (found || !loggedIn) return send(401, {}, anyCookie ? { 'Set-Cookie': sessions.clearCookie(req) } : {});
      return send(404);
    }
    const q = new URL(req.url, 'http://x').searchParams;
    if (loggedIn && path !== '/api/leave') leave.stay(sid);       // la page est là : pas de fermeture « en quittant »
    if (loggedIn && q.get('passive') !== '1') sessions.touch(sid);   // le battement de cœur passif ne compte pas comme activité
    let body = {};
    if (!found.route.raw && (req.method === 'POST' || req.method === 'PUT')) {
      if (!req.headers['content-type']?.startsWith('application/json')) return send(415);
      /* Corps JSON : 30 s pour arriver (2 min pour un gros envoi, comme une sauvegarde). Sinon un client qui l'envoie à
         raison d'1 octet de temps en temps garderait la connexion ouverte sans fin (M5 de l'audit). Les envois de fichiers
         (routes raw) et les terminaux ne sont pas concernés. */
      const slow = setTimeout(() => req.destroy(), (found.route.maxBody || BODY_MAX) > BODY_MAX ? 120e3 : 30e3);
      try { body = await readJson(req, found.route.maxBody); } finally { clearTimeout(slow); }
      if (body === null) return send(413, {}, { Connection: 'close' });
    }
    const ip = clientIp(req);
    await found.route.handler({ req, res, send, body, q, path, params: found.params, ip, sid, ...sessions.limiter(ip, loggedIn ? sid : null) });
  } catch (e) {
    if (res.headersSent) return res.destroy();
    if (found?.route.errors) return send(400, { error: found.route.errors(e) });
    console.error(e.message);
    send(400, { error: 'Requête invalide' });
  }
});
terminal.attach(server);
rdpgw.attachUpgrade(server);
vncgw.attachUpgrade(server);

// Pas de limite de durée sur le corps des requêtes (gros envois SFTP), mais en-têtes limités à 20 s
// et connexions inactives fermées : un client lent ne peut pas monopoliser le serveur.
server.requestTimeout = 0;
server.headersTimeout = 20000;
server.keepAliveTimeout = 5000;
server.maxHeadersCount = 100;
// Au plus 1 024 connexions à la fois (terminaux compris) : des milliers de connexions ouvertes n'épuisent pas la mémoire.
server.maxConnections = 1024;

/* ---------- Erreurs imprévues et arrêt ----------
   Une promesse rejetée sans traitement est journalisée sans arrêter le serveur (les sessions restent ouvertes).
   Une exception non rattrapée laisse un état incertain : on journalise, on enregistre, on quitte, Docker relance. */
process.on('unhandledRejection', e => console.error('Erreur non traitée :', e?.stack || e));
process.on('uncaughtException', e => { console.error('Erreur fatale :', e?.stack || e); flushLog(); process.exit(1); });
let stopping = false;
function shutdown(signal) {
  if (stopping) return; stopping = true;
  console.log(`${signal} reçu : arrêt de CometSSH…`);
  server.close();
  terminal.closeAll();
  rdpgw.closeAll();
  vncgw.closeAll();
  sftp.closeAll();
  flushLog();
  setTimeout(() => process.exit(0), 1500).unref();   // laisse partir les derniers messages
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

const listenPort = process.env.LISTEN_PORT !== undefined && process.env.LISTEN_PORT !== '' ? Number(process.env.LISTEN_PORT) : 3000;
server.listen(listenPort, () => {
  const port = server.address().port;
  console.log(`CometSSH sur le port ${port}`);
  if (config.WEAK_KEY) console.log('  ATTENTION : MASTER_KEY trop simple (peu de caractères différents). Elle protège tous les identifiants enregistrés.\n'
    + '  Ne la changez pas sur place : identifiants, double authentification et clé CometSSH deviendraient illisibles.\n'
    + '  Pour en changer : exportez une sauvegarde avec identifiants, repartez d’une installation neuve (dossier data/ vide)\n'
    + '  avec une clé tirée au hasard (openssl rand -hex 32), restaurez la sauvegarde, puis réactivez la double authentification.');
  if (!config.DOMAIN) console.log('  ATTENTION : HTTP sans chiffrement (DOMAIN non défini). Fortement déconseillé hors environnement de test :\n'
    + '  mot de passe, codes de double authentification, session et terminaux circulent en clair sur le réseau.\n'
    + '  Passez en HTTPS (DOMAIN + reverse proxy) ou accédez à CometSSH par un VPN.');
  if (config.DOMAIN) console.log(`  Domaine : https://${config.DOMAIN} (les accès par un autre nom ou l'IP y sont redirigés)`);
  if (config.PROXY_ALL) console.log('  Reverse proxy : tous les clients sont considérés comme des proxys (TRUST_PROXY=1).\n'
    + '  ATTENTION : sûr seulement si CometSSH n’est joignable que par le proxy (BIND=127.0.0.1). Sinon, indiquez l’adresse du proxy (TRUST_PROXY=172.18.0.0/16 par ex.).');
  else if (config.PROXIES) console.log(`  Reverse proxy accepté depuis : ${config.proxyRanges.join(', ')}`);
  console.log(`  Serveurs autorisés : ${config.allowList?.join(', ') || 'tous (SSH_ALLOW non défini)'}`);
  if (require('./notify').active()) console.log('  Notifications : actives (vérification des serveurs toutes les 5 minutes)');
  require('./monitor').start();
  require('./autobackup').start();
  if (require('./autobackup').enabled()) console.log('  Sauvegarde automatique : active (data/sauvegardes)');
});
