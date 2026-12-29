'use strict';
/* Relais RDCleanPath natif intégré à CometSSH (0 Mo au repos, aucun conteneur externe).
   Implémente le protocole ASN.1 DER RDCleanPath v1 (version 3390) utilisé par IronRDP WASM :
   WebSocket (/jet/rdp) ↔ TCP + X.224 + TLS vers le serveur RDP cible (validé côté serveur). */
const crypto = require('crypto');
const net = require('net');
const tls = require('tls');
const { WebSocket, WebSocketServer } = require('ws');
const { hostAllowed, sameOrigin } = require('./net');
const sessions = require('./sessions');

const VERSION_1 = 3390; // 3389 + 1 (ironrdp-rdcleanpath)
const ERR_GENERAL = 1;
const ERR_NEGOTIATION = 2;
const MAX_PER_SESSION = 8;
const TOKEN_TTL_MS = 60_000;
const HANDSHAKE_TIMEOUT_MS = 15_000;
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

/* ---------- Encodage / Décodage ASN.1 DER minimal (RDCleanPath v1) ---------- */
function encodeLen(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) { bytes.unshift(n & 0xff); n >>>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derWrap(tag, body) {
  return Buffer.concat([Buffer.from([tag]), encodeLen(body.length), body]);
}

function derInt(value) {
  let n = Math.max(0, Math.trunc(value));
  const bytes = [];
  do { bytes.unshift(n & 0xff); n = Math.floor(n / 256); } while (n > 0);
  if (bytes[0] & 0x80) bytes.unshift(0x00);
  return derWrap(0x02, Buffer.from(bytes));
}

const derOctet = buf => derWrap(0x04, Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
const derUtf8 = str => derWrap(0x0c, Buffer.from(String(str), 'utf8'));
const derSeq = items => derWrap(0x30, Buffer.concat(items));
const derExplicit = (num, inner) => derWrap(0xa0 | (num & 0x1f), inner);

function readTlv(buf, offset) {
  if (offset >= buf.length) throw new Error('DER tronqué');
  const tag = buf[offset++];
  if (offset >= buf.length) throw new Error('Longueur DER tronquée');
  const first = buf[offset++];
  let len = 0;
  if (first < 0x80) {
    len = first;
  } else {
    const count = first & 0x7f;
    if (count === 0 || count > 3 || offset + count > buf.length) throw new Error('Longueur DER invalide');
    for (let i = 0; i < count; i++) len = len * 256 + buf[offset++];
  }
  if (len < 0 || len > buf.length - offset) throw new Error('Contenu DER tronqué');
  return { tag, value: buf.subarray(offset, offset + len), next: offset + len };
}

function readDerInt(buf) {
  const { tag, value } = readTlv(buf, 0);
  if (tag !== 0x02 || value.length === 0 || value.length > 6) throw new Error('Entier DER invalide');
  let n = 0;
  for (const b of value) n = n * 256 + b;
  return n;
}

function readDerUtf8(buf) {
  const { tag, value } = readTlv(buf, 0);
  if (tag !== 0x0c) throw new Error('Chaîne UTF8 DER invalide');
  return value.toString('utf8');
}

function readDerOctet(buf) {
  const { tag, value } = readTlv(buf, 0);
  if (tag !== 0x04) throw new Error('OctetString DER invalide');
  return Buffer.from(value);
}

function decodeRequest(buf) {
  const outer = readTlv(buf, 0);
  if (outer.tag !== 0x30) throw new Error('SEQUENCE RDCleanPath attendue');
  const req = { version: 0, destination: '', proxyAuth: '', preconnectionBlob: '', x224: null };
  let pos = 0;
  while (pos < outer.value.length) {
    const field = readTlv(outer.value, pos);
    if (field.next <= pos) throw new Error('DER invalide');
    pos = field.next;
    if (field.tag === 0xa0) req.version = readDerInt(field.value);
    else if (field.tag === 0xa2) req.destination = readDerUtf8(field.value);
    else if (field.tag === 0xa3) req.proxyAuth = readDerUtf8(field.value);
    else if (field.tag === 0xa5) req.preconnectionBlob = readDerUtf8(field.value);
    else if (field.tag === 0xa6) req.x224 = readDerOctet(field.value);
  }
  return req;
}

function encodeResponse({ x224Confirm, certChain, serverAddr }) {
  // Tag [8] est réservé (ocsp_response commenté dans ironrdp-rdcleanpath) : server_addr porte le tag EXPLICIT [9] (0xA9).
  const fields = [
    derExplicit(0, derInt(VERSION_1)),
    derExplicit(6, derOctet(x224Confirm)),
    derExplicit(7, derSeq(certChain.map(derOctet))),
    derExplicit(9, derUtf8(serverAddr)),
  ];
  return derSeq(fields);
}

function encodeError({ errorCode = ERR_GENERAL, httpStatusCode, wsaLastError, tlsAlertCode } = {}) {
  const errFields = [derExplicit(0, derInt(errorCode))];
  if (httpStatusCode !== undefined) errFields.push(derExplicit(1, derInt(httpStatusCode)));
  if (wsaLastError !== undefined) errFields.push(derExplicit(2, derInt(wsaLastError)));
  if (tlsAlertCode !== undefined) errFields.push(derExplicit(3, derInt(tlsAlertCode)));
  return derSeq([
    derExplicit(0, derInt(VERSION_1)),
    derExplicit(1, derSeq(errFields)),
  ]);
}

/* ---------- Extraction chaîne X.509 & lecture TPKT X.224 ---------- */
function extractCertChain(tlsSock) {
  const chain = [];
  const seen = new Set();
  let cert = tlsSock.getPeerCertificate(true);
  while (cert && cert.raw && Buffer.isBuffer(cert.raw)) {
    const key = cert.fingerprint256 || cert.raw.toString('hex');
    if (seen.has(key)) break;
    seen.add(key);
    chain.push(Buffer.from(cert.raw));
    if (!cert.issuerCertificate || cert.issuerCertificate === cert) break;
    cert = cert.issuerCertificate;
  }
  return chain;
}

function readX224Confirm(tcp, x224Request, timeoutMs) {
  return new Promise((resolve, reject) => {
    let acc = Buffer.alloc(0);
    const timer = setTimeout(() => { cleanup(); reject(new Error('Délai dépassé sur la négociation X.224')); }, timeoutMs);
    const onData = chunk => {
      acc = acc.length ? Buffer.concat([acc, chunk]) : chunk;
      if (acc.length < 4) return;
      if (acc[0] !== 0x03) { cleanup(); return reject(new Error('Réponse TPKT X.224 invalide')); }
      const total = acc.readUInt16BE(2);
      if (total < 11 || total > 4096) { cleanup(); return reject(new Error('Longueur TPKT X.224 invalide')); }
      if (acc.length >= total) {
        cleanup();
        resolve(acc.subarray(0, total));
      }
    };
    const onErr = err => { cleanup(); reject(err); };
    const onClose = () => { cleanup(); reject(new Error('Connexion fermée avant la réponse X.224')); };
    function cleanup() {
      clearTimeout(timer);
      tcp.off('data', onData);
      tcp.off('error', onErr);
      tcp.off('close', onClose);
    }
    tcp.on('data', onData);
    tcp.on('error', onErr);
    tcp.on('close', onClose);
    tcp.write(x224Request);
  });
}

function openTcpAndTls(ip, port, servername, x224Request) {
  return new Promise((resolve, reject) => {
    const tcp = net.connect({ host: ip, port });
    const timer = setTimeout(() => { tcp.destroy(); reject(new Error('Serveur RDP injoignable (délai dépassé)')); }, HANDSHAKE_TIMEOUT_MS);
    const fail = err => { clearTimeout(timer); try { tcp.destroy(); } catch {} reject(err); };
    tcp.once('error', fail);
    tcp.once('connect', async () => {
      tcp.off('error', fail);
      try {
        const x224Confirm = await readX224Confirm(tcp, x224Request, HANDSHAKE_TIMEOUT_MS);
        const tlsOpts = { socket: tcp, rejectUnauthorized: false };
        if (servername && !net.isIP(servername)) tlsOpts.servername = servername;
        const tlsSock = tls.connect(tlsOpts);
        const failTls = err => { clearTimeout(timer); try { tlsSock.destroy(); } catch {} reject(err); };
        tlsSock.once('error', failTls);
        tlsSock.once('secureConnect', () => {
          clearTimeout(timer);
          tlsSock.off('error', failTls);
          const certChain = extractCertChain(tlsSock);
          if (!certChain.length) {
            try { tlsSock.destroy(); } catch {}
            return reject(new Error('Certificat TLS du serveur RDP introuvable'));
          }
          resolve({ tlsSock, x224Confirm, certChain });
        });
      } catch (err) {
        fail(err);
      }
    });
  });
}

/* ---------- Jetons à usage unique & gestion des sessions WebSocket ---------- */
const tokens = new Map(); // token → { sid, ip, port, servername, destination, exp }
const active = new Map(); // ws → { sid, tlsSock }

function sweepTokens() {
  const now = Date.now();
  for (const [k, v] of tokens) if (v.exp <= now) tokens.delete(k);
}

function issueToken({ sid, ip, port, servername, destination }) {
  sweepTokens();
  const token = crypto.randomBytes(32).toString('base64url');
  tokens.set(token, { sid, ip, port, servername: servername || '', destination, exp: Date.now() + TOKEN_TTL_MS });
  return token;
}

sessions.onEnd(sid => {
  for (const [k, v] of tokens) if (v.sid === sid) tokens.delete(k);
  for (const [ws, entry] of [...active.entries()]) {
    if (entry.sid === sid) {
      active.delete(ws);
      try { entry.tlsSock?.destroy(); } catch {}
      try { ws.close(1000, 'Session terminée'); } catch {}
    }
  }
});

const enabled = () => true;

function attachUpgrade(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });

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

    wss.handleUpgrade(req, socket, head, ws => handleClient(ws, sid));
  });
}

function handleClient(ws, sid) {
  const entry = { sid, tlsSock: null };
  active.set(ws, entry);

  let state = 'handshake'; // 'handshake' | 'relay' | 'closed'
  const cleanup = () => {
    if (state === 'closed') return;
    state = 'closed';
    active.delete(ws);
    try { entry.tlsSock?.destroy(); } catch {}
    entry.tlsSock = null;
    try { if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close(); } catch {}
  };

  const failAndClose = (errOpts) => {
    try {
      if (ws.readyState === WebSocket.OPEN) ws.send(encodeError(errOpts), { binary: true });
    } catch {}
    cleanup();
  };

  const hsTimer = setTimeout(() => {
    if (state === 'handshake') failAndClose({ errorCode: ERR_GENERAL, httpStatusCode: 408 });
  }, HANDSHAKE_TIMEOUT_MS);

  ws.on('close', () => { clearTimeout(hsTimer); cleanup(); });
  ws.on('error', () => { clearTimeout(hsTimer); cleanup(); });

  ws.on('message', async (data) => {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (state === 'relay') {
      if (entry.tlsSock && !entry.tlsSock.destroyed) {
        if (!entry.tlsSock.write(buf) && ws._socket && !ws._socket.destroyed) {
          ws._socket.pause();
          entry.tlsSock.once('drain', () => { if (!ws._socket?.destroyed) ws._socket?.resume(); });
        }
      }
      return;
    }
    if (state !== 'handshake') return;
    clearTimeout(hsTimer);
    state = 'connecting';

    let pdu;
    try { pdu = decodeRequest(buf); }
    catch { return failAndClose({ errorCode: ERR_GENERAL, httpStatusCode: 400 }); }

    if (pdu.version !== VERSION_1 || !pdu.proxyAuth || !pdu.x224 || pdu.x224.length < 11) {
      return failAndClose({ errorCode: ERR_GENERAL, httpStatusCode: 400 });
    }

    sweepTokens();
    const tok = tokens.get(pdu.proxyAuth);
    tokens.delete(pdu.proxyAuth); // usage unique strict
    if (!tok || tok.sid !== sid) {
      return failAndClose({ errorCode: ERR_GENERAL, httpStatusCode: 401 });
    }

    try {
      const { tlsSock, x224Confirm, certChain } = await openTcpAndTls(tok.ip, tok.port, tok.servername, pdu.x224);
      if (state !== 'connecting' || ws.readyState !== WebSocket.OPEN) {
        try { tlsSock.destroy(); } catch {}
        return cleanup();
      }
      entry.tlsSock = tlsSock;
      tlsSock.setTimeout(IDLE_TIMEOUT_MS);
      tlsSock.on('timeout', cleanup);
      tlsSock.on('error', cleanup);
      tlsSock.on('close', cleanup);
      let tlsPaused = false;
      tlsSock.on('data', chunk => {
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.send(chunk, { binary: true }, () => {
          if (tlsPaused && !tlsSock.destroyed && ws.bufferedAmount < 1 << 18) {
            tlsPaused = false;
            tlsSock.resume();
          }
        });
        if (!tlsPaused && ws.bufferedAmount > 1 << 20) {
          tlsPaused = true;
          tlsSock.pause();
        }
      });

      const resp = encodeResponse({ x224Confirm, certChain, serverAddr: tok.destination });
      state = 'relay';
      ws.send(resp, { binary: true });
    } catch {
      failAndClose({ errorCode: ERR_NEGOTIATION, httpStatusCode: 502 });
    }
  });
}

function closeAll() {
  tokens.clear();
  for (const [ws, entry] of [...active.entries()]) {
    active.delete(ws);
    try { entry.tlsSock?.destroy(); } catch {}
    try { ws.close(1012, 'Redémarrage'); } catch {}
  }
}

module.exports = {
  enabled,
  issueToken,
  attachUpgrade,
  closeAll,
  // Exportés pour les tests unitaires ASN.1 DER & handshake TLS
  VERSION_1,
  decodeRequest,
  encodeResponse,
  encodeError,
  openTcpAndTls,
};
