'use strict';
/* Faux serveurs Gotify pour les tests. Chacun note les requêtes reçues (chemin, jeton) dans .requests.
   - http  : Gotify sans chiffrement (le jeton y passerait en clair) ;
   - https : certificat de test pour « localhost » (fichier cert à donner à CometSSH par NODE_EXTRA_CA_CERTS) ;
     option redirectTo : répond par une redirection vers cette adresse au lieu d'accepter le message. */
const http = require('http'), https = require('https');
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

function certificat() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-cert-'));
  const key = path.join(dir, 'key.pem'), cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  return { dir, key, cert };
}

function fauxGotify({ tls = null, redirectTo = null } = {}) {
  const requests = [];
  const handler = (req, res) => {
    let body = ''; req.on('data', d => body += d);
    req.on('end', () => {
      requests.push({ path: req.url, token: req.headers['x-gotify-key'] || null, ua: req.headers['user-agent'] || null, body });
      if (redirectTo) { res.writeHead(307, { Location: redirectTo }); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"id":1}');
    });
  };
  const server = tls ? https.createServer({ key: fs.readFileSync(tls.key), cert: fs.readFileSync(tls.cert) }, handler) : http.createServer(handler);
  server.requests = requests;
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok(server)));
}
module.exports = { fauxGotify, certificat };
