'use strict';
/* Relais WebSocket authentifié vers la passerelle optionnelle Devolutions Gateway (IronRDP).
   Strictement limité à /jet/rdp, avec vérification d'origine (anti-CSWSH), limite par session
   et coupure propre à la fin de session CometSSH. */
const net = require('net');
const tls = require('tls');
const config = require('./config');
const { hostAllowed, sameOrigin } = require('./net');
const sessions = require('./sessions');

const enabled = () => !!config.RDP_GATEWAY_URL;
const target = enabled() ? new URL(config.RDP_GATEWAY_URL) : null;
const authHeader = config.RDP_GATEWAY_USER
  ? 'Basic ' + Buffer.from(`${config.RDP_GATEWAY_USER}:${config.RDP_GATEWAY_PASS}`).toString('base64')
  : null;
const MAX_PER_SESSION = 8;
const active = new Map(); // socket → { sid, up }

sessions.onEnd(sid => {
  for (const [socket, entry] of [...active.entries()]) {
    if (entry.sid === sid) {
      active.delete(socket);
      try { entry.up.destroy(); } catch {}
      try { socket.destroy(); } catch {}
    }
  }
});

function attachUpgrade(server) {
  if (!enabled()) return;
  server.on('upgrade', (req, socket, head) => {
    const path = (req.url || '').split('?')[0];
    if (path !== '/jet/rdp') return;
    if (!req.headers.origin || !hostAllowed(req) || !sameOrigin(req) || !sessions.authed(req)) {
      return socket.destroy();
    }
    const sid = sessions.token(req);
    let count = 0;
    for (const e of active.values()) if (e.sid === sid) count++;
    if (count >= MAX_PER_SESSION) return socket.destroy();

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
    up.setTimeout(30 * 60 * 1000);
    const cleanup = () => {
      active.delete(socket);
      try { up.destroy(); } catch {}
      try { socket.destroy(); } catch {}
    };
    active.set(socket, { sid, up });
    up.on('timeout', cleanup);
    up.on('error', cleanup);
    up.on('close', cleanup);
    socket.on('error', cleanup);
    socket.on('close', cleanup);
  });
}

module.exports = { enabled, attachUpgrade };
