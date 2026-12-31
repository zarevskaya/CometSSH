'use strict';
// Wake-on-LAN (paquet magique UDP 102 octets : 6 × 0xFF + 16 × adresse MAC). 0 dépendance externe.
const dgram = require('dgram');
const net = require('net');

// Accepte AA:BB:CC:DD:EE:FF, AA-BB-CC-DD-EE-FF, AABB.CCDD.EEFF ou AABBCCDDEEFF ; renvoie '' si vide, null si invalide.
function cleanMac(raw) {
  if (raw == null) return '';
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return '';
  const m = /^([0-9a-f]{2})([:-])([0-9a-f]{2})\2([0-9a-f]{2})\2([0-9a-f]{2})\2([0-9a-f]{2})\2([0-9a-f]{2})$/i.exec(s)
    || /^([0-9a-f]{2})([0-9a-f]{2})\.([0-9a-f]{2})([0-9a-f]{2})\.([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s)
    || /^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s);
  if (!m) return null;
  const bytes = m.length === 8 ? [m[1], m[3], m[4], m[5], m[6], m[7]] : m.slice(1, 7);
  return bytes.map(b => b.toUpperCase()).join(':');
}

// Adresse IPv4 de diffusion (broadcast) facultative ; '' si vide, null si invalide.
function cleanBroadcast(raw) {
  if (raw == null) return '';
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return '';
  return net.isIPv4(s) ? s : null;
}

function magicPacket(mac) {
  const norm = cleanMac(mac);
  if (!norm) throw new Error('Adresse MAC invalide');
  const macBuf = Buffer.from(norm.split(':').map(h => parseInt(h, 16)));
  const pkt = Buffer.alloc(102);
  pkt.fill(0xff, 0, 6);
  for (let i = 0; i < 16; i++) macBuf.copy(pkt, 6 + i * 6);
  return pkt;
}

function wake(mac, { broadcast = '255.255.255.255', port = 9 } = {}) {
  const norm = cleanMac(mac);
  if (!norm) return Promise.reject(new Error('Adresse MAC invalide'));
  const target = cleanBroadcast(broadcast) || '255.255.255.255';
  const pkt = magicPacket(norm);
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      try { sock.close(); } catch {}
      if (err) reject(err); else resolve({ mac: norm, broadcast: target, port });
    };
    sock.once('error', finish);
    sock.bind(0, () => {
      try { sock.setBroadcast(true); } catch {}
      sock.send(pkt, 0, pkt.length, port, target, err => finish(err));
    });
  });
}

module.exports = { cleanMac, cleanBroadcast, magicPacket, wake };
