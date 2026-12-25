'use strict';
/* Proxy HTTP + WebSocket authentifié vers la passerelle optionnelle Devolutions Gateway (IronRDP).
   Tout passe sous /jet/*, protégé par la session CometSSH : aucun port 7171 exposé sur le réseau. */
const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const config = require('./config');
const { hostAllowed } = require('./net');
const sessions = require('./sessions');

const enabled = () => !!config.RDP_GATEWAY_URL;
const target = enabled() ? new URL(config.RDP_GATEWAY_URL) : null;
const authHeader = config.RDP_GATEWAY_USER
  ? 'Basic ' + Buffer.from(`${config.RDP_GATEWAY_USER}:${config.RDP_GATEWAY_PASS}`).toString('base64')
  : null;

function proxyHttp(req, res) {
  if (!enabled() || !req.url.startsWith('/jet/')) return false;
  if (!sessions.authed(req)) {
    res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Authentification CometSSH requise');
    return true;
  }
  const mod = target.protocol === 'https:' ? https : http;
  const headers = { ...req.headers, host: target.host };
  delete headers.cookie; // ne transmet jamais le cookie de session CometSSH au sidecar
  if (authHeader) headers.authorization = authHeader;
  // Devolutions Gateway répond 200 sur /jet/webapp/client et 404 avec un slash final.
  const upstreamPath = req.url.replace(/^\/jet\/webapp\/client\/(?=[?#]|$)/, '/jet/webapp/client');
  const isAppToken = req.method === 'POST' && upstreamPath.split('?')[0] === '/jet/webapp/app-token';

  const forward = bodyBuf => {
    if (bodyBuf !== null) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = Buffer.byteLength(bodyBuf);
    }
    const up = mod.request({
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: upstreamPath,
      method: req.method,
      headers,
    }, upRes => {
      const outHeaders = { ...upRes.headers };
      // Retire les en-têtes globaux restrictifs posés par main.js avant de répondre.
      res.removeHeader('X-Frame-Options');
      res.removeHeader('Content-Security-Policy');
      // Permet l'intégration de la webapp IronRDP (WASM + scripts internes) dans l'onglet iframe de CometSSH uniquement.
      outHeaders['x-frame-options'] = 'SAMEORIGIN';
      outHeaders['content-security-policy'] = [
        "default-src 'self' blob: data:",
        "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:",
        "style-src 'self' 'unsafe-inline' https://cdnfonts.devolutions.net",
        "font-src 'self' data: https://cdnfonts.devolutions.net",
        "img-src 'self' data: blob:",
        "connect-src 'self' ws: wss: blob: data:",
        "worker-src 'self' blob:",
        "frame-ancestors 'self'",
      ].join('; ');
      res.writeHead(upRes.statusCode || 502, outHeaders);
      upRes.pipe(res);
    });
    up.on('error', e => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Passerelle IronRDP injoignable : ${e.message}`);
      } else res.destroy();
    });
    if (bodyBuf !== null) up.end(bodyBuf);
    else req.pipe(up);
  };

  if (isAppToken && config.RDP_GATEWAY_USER) {
    // Remplace le « subject » par l'utilisateur interne de la passerelle (SSO transparent via la session CometSSH).
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size <= 16384) chunks.push(c); });
    req.on('end', () => {
      let json = {};
      try { json = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
      json.subject = config.RDP_GATEWAY_USER;
      if (!json.content_type) json.content_type = 'WEBAPP';
      forward(Buffer.from(JSON.stringify(json)));
    });
    return true;
  }

  forward(null);
  return true;
}

function attachUpgrade(server) {
  if (!enabled()) return;
  server.on('upgrade', (req, socket, head) => {
    if (!req.url || !req.url.startsWith('/jet/')) return;
    if (!hostAllowed(req) || !sessions.authed(req)) return socket.destroy();

    const isTls = target.protocol === 'https:';
    const port = Number(target.port || (isTls ? 443 : 80));
    const up = (isTls ? tls : net).connect(port, target.hostname, () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const k = req.rawHeaders[i], v = req.rawHeaders[i + 1];
        const kl = k.toLowerCase();
        if (kl === 'host' || kl === 'cookie' || kl === 'authorization') continue;
        lines.push(`${k}: ${v}`);
      }
      lines.push(`Host: ${target.host}`);
      if (authHeader) lines.push(`Authorization: ${authHeader}`);
      up.write(lines.join('\r\n') + '\r\n\r\n');
      if (head && head.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });
}

module.exports = { enabled, proxyHttp, attachUpgrade };
