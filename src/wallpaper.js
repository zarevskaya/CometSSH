'use strict';
/* Fonds d'écran de l'application (Paramètres › Apparence) :
   - app : data/fond-ecran (db.settings.fondEcran)
   - login : data/fond-connexion (db.settings.fondConnexion, public pour l'écran de connexion)
   L'image est reconnue à ses premiers octets (signature PNG, JPEG ou WebP), jamais au nom ni au type annoncé :
   un SVG (qui peut contenir du code), une page HTML ou tout autre fichier est refusé. 5 Mo au plus. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA, db, save } = require('./store');

const FILE = path.join(DATA, 'fond-ecran');
const FILE_LOGIN = path.join(DATA, 'fond-connexion');
const MAX = 5 * 1024 * 1024;

function slotInfo(slot = 'app') {
  return slot === 'login'
    ? { file: FILE_LOGIN, key: 'fondConnexion' }
    : { file: FILE, key: 'fondEcran' };
}

function typeOf(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// Texte base64 → image vérifiée { type, buf }, ou { error }.
function decode(data) {
  if (typeof data !== 'string' || !data) return { error: 'Image manquante' };
  if (data.length > Math.ceil(MAX / 3) * 4 + 4) return { error: 'Image trop lourde : 5 Mo au plus', status: 413 };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { error: 'Image illisible' };
  const buf = Buffer.from(data, 'base64');
  if (buf.length > MAX) return { error: 'Image trop lourde : 5 Mo au plus', status: 413 };
  const type = typeOf(buf);
  if (!type) return { error: 'Format non pris en charge : choisissez une image JPEG, PNG ou WebP' };
  return { type, buf };
}

// Écrit l'image (fichier temporaire puis renommage : jamais d'image à moitié écrite) et l'enregistre dans les réglages.
function install({ type, buf }, slot = 'app') {
  const { file, key } = slotInfo(slot);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, buf, { mode: 0o600 });
  fs.renameSync(tmp, file);
  db.settings[key] = { type, v: crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16) };
  return db.settings[key];
}

function remove(slot = 'app') {
  const { file, key } = slotInfo(slot);
  fs.rmSync(file, { force: true });
  delete db.settings[key];
}

const current = (slot = 'app') => {
  const { file, key } = slotInfo(slot);
  const m = db.settings[key];
  return m && fs.existsSync(file) ? { type: m.type, v: m.v } : null;
};

// Pour la sauvegarde : l'image elle-même, en base64.
function exportImage(slot = 'app') {
  const { file } = slotInfo(slot);
  const m = current(slot);
  if (!m) return undefined;
  try { return { type: m.type, data: fs.readFileSync(file).toString('base64') }; } catch { return undefined; }
}

module.exports = { FILE, FILE_LOGIN, MAX, typeOf, decode, install, remove, current, exportImage, save };
