'use strict';
/* Fichiers de l'interface : lus et compressés une seule fois au démarrage, puis servis depuis la mémoire.
   L'ETag permet au navigateur de garder sa copie : un rechargement ne coûte qu'un « 304 Not Modified ». */
const fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const { version: APP_VERSION } = require('../package.json');
const { RULES, fatal } = require('./util');
const { LOOK_ICONS, LOOK_COLORS } = require('./look');

const ROOT = path.resolve(__dirname, '..');
const FILES = {
  '/': ['public/index.html', 'text/html'],
  '/style.css': ['public/style.css', 'text/css'],
  '/xterm.js': ['node_modules/@xterm/xterm/lib/xterm.js', 'text/javascript'],
  '/xterm.css': ['node_modules/@xterm/xterm/css/xterm.css', 'text/css'],
  '/fit.js': ['node_modules/@xterm/addon-fit/lib/addon-fit.js', 'text/javascript'],
  '/search.js': ['node_modules/@xterm/addon-search/lib/addon-search.js', 'text/javascript'],
  '/fonts/geist.woff2': ['node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2', 'font/woff2'],
  '/fonts/geist-mono.woff2': ['node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2', 'font/woff2'],
  // Application installable (PWA) : fiche, icônes, script hors ligne et page « injoignable ».
  '/manifest.webmanifest': ['public/manifest.webmanifest', 'application/manifest+json'],
  '/sw.js': ['public/sw.js', 'text/javascript'],
  '/offline.html': ['public/offline.html', 'text/html'],
  '/icon.svg': ['public/icon.svg', 'image/svg+xml'],
  '/favicon.ico': ['public/icons/favicon-32.png', 'image/png'],
  '/icons/favicon-32.png': ['public/icons/favicon-32.png', 'image/png'],
  // Logo CometSSH : complet (image + nom) à la connexion et hors ligne, symbole seul ailleurs.
  '/brand/logo.webp': ['public/brand/logo.webp', 'image/webp'],
  '/brand/mark.webp': ['public/brand/mark.webp', 'image/webp'],
  '/icons/icon-192.png': ['public/icons/icon-192.png', 'image/png'],
  '/icons/icon-512.png': ['public/icons/icon-512.png', 'image/png'],
  '/icons/maskable-512.png': ['public/icons/maskable-512.png', 'image/png'],
  '/icons/apple-touch-icon.png': ['public/icons/apple-touch-icon.png', 'image/png'],
  '/apple-touch-icon.png': ['public/icons/apple-touch-icon.png', 'image/png'],
};

/* L'interface est écrite en plusieurs fichiers (public/js/, lus dans l'ordre de leur numéro) mais servie en un seul,
   sans outil de construction. Elle reçoit en tête les règles du serveur : une seule définition des deux côtés. */
function bundle() {
  const dir = path.join(ROOT, 'public/js');
  const files = fs.readdirSync(dir).filter(f => /^\d+-[\w-]+\.js$/.test(f)).sort();
  const parts = files.map(f => fs.readFileSync(path.join(dir, f), 'utf8'));
  // Tous les fichiers partagent la même portée : deux « function x » se remplaceraient sans bruit. Mieux vaut ne pas démarrer.
  const seen = new Map();
  parts.forEach((src, i) => {
    for (const [, name] of src.matchAll(/^(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      if (seen.has(name)) fatal(`public/js : « ${name} » est défini dans ${seen.get(name)} et dans ${files[i]}. Renommez l’un des deux.`);
      seen.set(name, files[i]);
    }
  });
  const rules = { username: RULES.username.source, usernameHelp: RULES.usernameHelp, passwordMin: RULES.passwordMin, passwordMax: RULES.passwordMax };
  const look = { icons: LOOK_ICONS, colors: LOOK_COLORS };
  return Buffer.from(`'use strict';\nconst APP_VERSION = ${JSON.stringify(APP_VERSION)};\nconst RULES = ${JSON.stringify(rules)};\nconst LOOK = ${JSON.stringify(look)};\n` + parts.join(''));
}

/* Éditeur de texte (CodeMirror 5) : chargé par l'interface seulement à l'ouverture du premier fichier. */
const CM = 'node_modules/codemirror/';
const EDITOR_JS = ['lib/codemirror.js',
  ...['mode/simple', 'search/searchcursor', 'edit/matchbrackets', 'edit/closebrackets', 'selection/active-line', 'comment/comment'].map(a => `addon/${a}.js`),
  ...['xml', 'javascript', 'css', 'htmlmixed', 'clike', 'shell', 'yaml', 'properties', 'python', 'nginx', 'dockerfile', 'toml',
    'markdown', 'sql', 'lua', 'go', 'rust', 'ruby', 'diff'].map(m => `mode/${m}/${m}.js`)];
const concat = files => () => Buffer.concat(files.map(f => Buffer.from(fs.readFileSync(path.join(ROOT, CM, f), 'utf8') + '\n;\n')));

/* Compression faite en arrière-plan (fils de travail de Node) : le serveur répond dès le démarrage.
   Une requête arrivée avant la fin attend simplement que son fichier soit prêt (une seconde au plus). */
const { promisify } = require('util');
const brotli = promisify(zlib.brotliCompress), gzip = promisify(zlib.gzip);
const assets = new Map([...Object.entries(FILES), ['/app.js', [bundle, 'text/javascript']],
  ['/editor.js', [concat(EDITOR_JS), 'text/javascript']], ['/editor.css', [concat(['lib/codemirror.css']), 'text/css']],
].map(([url, [file, type]]) => {
  const raw = typeof file === 'function' ? file() : fs.readFileSync(path.join(ROOT, file)), font = type.startsWith('font/');
  const binary = font || type.startsWith('image/') && type !== 'image/svg+xml';   // déjà compressés : ni jeu de caractères, ni compression
  const a = {
    type: binary ? type : type + '; charset=utf-8',
    cache: font ? 'public, max-age=604800, immutable' : 'no-cache',   // le reste est revalidé : une mise à jour est vue tout de suite
    etag: '"' + crypto.createHash('sha256').update(raw).digest('base64url').slice(0, 22) + '"',
    raw, br: null, gzip: null,
  };
  // Les polices et images sont déjà compressées.
  a.ready = binary ? Promise.resolve() : Promise.all([
    brotli(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }).then(b => { a.br = b; }),
    gzip(raw, { level: 9 }).then(b => { a.gzip = b; }),
  ]).catch(e => console.error('Compression impossible pour', url, e.message));   // le fichier reste servi non compressé
  return [url, a];
}));

// IronRDP WASM (6 Mo) : servi à la demande depuis le disque (0 Mo en RAM tant qu'aucune session RDP n'est ouverte).
const IRON_RDP_PATH = path.join(ROOT, 'node_modules/@devolutions/iron-remote-desktop-rdp/iron-remote-desktop-rdp.js');
function serveIronRdp(req, res) {
  let st;
  try { st = fs.statSync(IRON_RDP_PATH); } catch { return false; }
  const etag = `"rdp-${st.size}-${Math.trunc(st.mtimeMs)}"`;
  const headers = { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=604800', ETag: etag, Vary: 'Accept-Encoding' };
  if (String(req.headers['if-none-match'] || '').split(/\s*,\s*/).includes(etag)) { res.writeHead(304, headers); res.end(); return true; }
  if (req.method === 'HEAD') { res.writeHead(200, headers); res.end(); return true; }
  const accept = String(req.headers['accept-encoding'] || '');
  const useGzip = /\bgzip\b/.test(accept);
  res.writeHead(200, { ...headers, ...(useGzip ? { 'Content-Encoding': 'gzip' } : { 'Content-Length': st.size }) });
  const stream = fs.createReadStream(IRON_RDP_PATH);
  stream.on('error', () => res.destroy());
  if (useGzip) stream.pipe(zlib.createGzip({ level: 4 })).pipe(res);
  else stream.pipe(res);
  return true;
}

// noVNC core (modules ES) : servi à la demande depuis le disque (0 Mo en RAM tant qu'aucune session VNC n'est ouverte).
const NOVNC_ROOT = path.resolve(ROOT, 'node_modules/@novnc/novnc');
function serveVnc(req, res, url) {
  const rel = url.slice('/vnc/'.length);
  if (!/^(core|vendor)\/[\w./-]+\.js$/.test(rel) || rel.includes('..')) return false;
  const full = path.resolve(NOVNC_ROOT, rel);
  if (!full.startsWith(NOVNC_ROOT + path.sep)) return false;
  let st;
  try { st = fs.statSync(full); } catch { return false; }
  if (!st.isFile()) return false;
  const etag = `"vnc-${st.size}-${Math.trunc(st.mtimeMs)}"`;
  const headers = { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=604800', ETag: etag, Vary: 'Accept-Encoding' };
  if (String(req.headers['if-none-match'] || '').split(/\s*,\s*/).includes(etag)) { res.writeHead(304, headers); res.end(); return true; }
  if (req.method === 'HEAD') { res.writeHead(200, headers); res.end(); return true; }
  const useGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  res.writeHead(200, { ...headers, ...(useGzip ? { 'Content-Encoding': 'gzip' } : { 'Content-Length': st.size }) });
  const stream = fs.createReadStream(full);
  stream.on('error', () => res.destroy());
  if (useGzip) stream.pipe(zlib.createGzip({ level: 4 })).pipe(res);
  else stream.pipe(res);
  return true;
}

// Sert le fichier si l'URL en est un (réponse envoyée dès qu'il est prêt) ; renvoie false sinon.
function serveAsset(req, res, url) {
  if (url === '/iron-rdp/rdp.js' && (req.method === 'GET' || req.method === 'HEAD')) return serveIronRdp(req, res);
  if (url.startsWith('/vnc/') && (req.method === 'GET' || req.method === 'HEAD')) return serveVnc(req, res, url);
  const a = assets.get(url);
  if (!a || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
  const headers = { 'Content-Type': a.type, 'Cache-Control': a.cache, ETag: a.etag, Vary: 'Accept-Encoding' };
  if (String(req.headers['if-none-match'] || '').split(/\s*,\s*/).includes(a.etag)) { res.writeHead(304, headers); res.end(); return true; }
  a.ready.then(() => {
    if (res.destroyed || res.writableEnded) return;
    const accept = String(req.headers['accept-encoding'] || '');
    const [body, enc] = a.br && /\bbr\b/.test(accept) ? [a.br, 'br'] : a.gzip && /\bgzip\b/.test(accept) ? [a.gzip, 'gzip'] : [a.raw, null];
    res.writeHead(200, { ...headers, 'Content-Length': body.length, ...(enc && { 'Content-Encoding': enc }) });
    res.end(req.method === 'HEAD' ? undefined : body);
  }).catch(() => res.destroy());
  return true;
}

module.exports = { serveAsset, bundle, raw: url => assets.get(url)?.raw };
