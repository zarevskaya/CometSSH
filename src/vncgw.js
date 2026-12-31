'use strict';
/* Relais VNC natif intégré à CometSSH (0 Mo au repos, aucun conteneur externe).
   Pont WebSocket (/jet/vnc?token=...) ↔ TCP brut vers le serveur VNC cible (validé côté serveur). */
const crypto = require('crypto');
const net = require('net');
const { WebSocket, WebSocketServer } = require('ws');
const { hostAllowed, sameOrigin } = require('./net');
const sessions = require('./sessions');

const MAX_PER_SESSION = 8;
const TOKEN_TTL_MS = 60_000;
const CONNECT_TIMEOUT_MS = 15_000;
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

const tokens = new Map(); // token -> { sid, ip, port, expiresAt }
const active = new Map(); // ws -> { sid, tcp }

function sweepTokens() {
  const now = Date.now();
  for (const [k, v] of tokens) if (v.expiresAt <= now) tokens.delete(k);
}

function issueToken({ sid, ip, port }) {
  sweepTokens();
  if (tokens.size >= 128) tokens.delete(tokens.keys().next().value);
  const token = crypto.randomBytes(32).toString('base64url');
  tokens.set(token, { sid, ip, port, expiresAt: Date.now() + TOKEN_TTL_MS });
  return token;
}

sessions.onEnd(sid => {
  for (const [k, v] of tokens) if (v.sid === sid) tokens.delete(k);
  for (const [ws, entry] of [...active.entries()]) {
    if (entry.sid === sid) {
      active.delete(ws);
      try { entry.tcp?.destroy(); } catch {}
      try { ws.close(1000, 'Session terminée'); } catch {}
    }
  }
});

function attachUpgrade(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const qIndex = (req.url || '').indexOf('?');
    const path = qIndex >= 0 ? req.url.slice(0, qIndex) : (req.url || '');
    if (path !== '/jet/vnc') return;
    if (!req.headers.origin || !hostAllowed(req) || !sameOrigin(req) || !sessions.authed(req)) {
      return socket.destroy();
    }
    const sid = sessions.token(req);
    const params = new URLSearchParams(qIndex >= 0 ? req.url.slice(qIndex + 1) : '');
    const rawToken = params.get('token') || '';
    sweepTokens();
    const tok = tokens.get(rawToken);
    tokens.delete(rawToken); // usage unique strict
    if (!tok || tok.sid !== sid) return socket.destroy();

    let count = 0;
    for (const e of active.values()) if (e.sid === sid) count++;
    if (count >= MAX_PER_SESSION) return socket.destroy();

    wss.handleUpgrade(req, socket, head, ws => handleClient(ws, sid, tok));
  });
}

function handleClient(ws, sid, tok) {
  const entry = { sid, tcp: null };
  active.set(ws, entry);
  let closed = false;
  let connected = false;
  const pending = [];

  const cleanup = (code = 1000, reason = '') => {
    if (closed) return;
    closed = true;
    active.delete(ws);
    clearTimeout(connTimer);
    try { entry.tcp?.destroy(); } catch {}
    entry.tcp = null;
    try {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(code, reason);
      }
    } catch {}
  };

  const tcp = net.createConnection({ host: tok.ip, port: tok.port });
  entry.tcp = tcp;
  tcp.setNoDelay(true);

  const connTimer = setTimeout(() => {
    if (!connected) cleanup(1011, 'Serveur VNC injoignable');
  }, CONNECT_TIMEOUT_MS);

  tcp.on('connect', () => {
    if (closed) return;
    connected = true;
    clearTimeout(connTimer);
    tcp.setTimeout(IDLE_TIMEOUT_MS);
    for (const chunk of pending) if (!tcp.destroyed) tcp.write(chunk);
    pending.length = 0;
  });

  tcp.on('timeout', () => cleanup(1000, 'Inactivité'));
  tcp.on('error', () => cleanup(1011, 'Erreur TCP VNC'));
  tcp.on('close', () => cleanup(1000, 'Connexion VNC fermée'));

  let tcpPaused = false;
  tcp.on('data', chunk => {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(chunk, { binary: true }, () => {
      if (tcpPaused && !tcp.destroyed && ws.bufferedAmount < 1 << 18) {
        tcpPaused = false;
        tcp.resume();
      }
    });
    if (!tcpPaused && ws.bufferedAmount > 1 << 20) {
      tcpPaused = true;
      tcp.pause();
    }
  });

  ws.on('message', data => {
    if (closed) return;
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (!connected) {
      if (pending.length < 32) pending.push(buf);
      return;
    }
    if (!tcp.destroyed && !tcp.write(buf) && ws._socket && !ws._socket.destroyed) {
      ws._socket.pause();
      tcp.once('drain', () => { if (!ws._socket?.destroyed) ws._socket?.resume(); });
    }
  });

  ws.on('close', () => cleanup());
  ws.on('error', () => cleanup());
}

function closeAll() {
  tokens.clear();
  for (const [ws, entry] of [...active.entries()]) {
    active.delete(ws);
    try { entry.tcp?.destroy(); } catch {}
    try { ws.close(1012, 'Redémarrage'); } catch {}
  }
}

module.exports = { enabled: () => true, issueToken, attachUpgrade, closeAll };
