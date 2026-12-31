'use strict';
// Explorateur de fichiers (SFTP) : liste, envoi, téléchargement, archives, dossiers, renommage, suppression.
const posix = require('path').posix;
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const { validPath, validName } = require('../util');
const { audit, findHost } = require('../store');
const sftp = require('../sftp');
const archives = require('../archives');
const search = require('../search');

const attachment = name => `attachment; filename*=UTF-8''${encodeURIComponent(name)
  .replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`;
const BAD_PATH = { error: 'Chemin invalide' };
const BAD_ARCHIVE = { error: 'Chemin ou format invalide' };
/* Chemin à archiver, normalisé : « // », « /. » ou « /x/.. » désignent aussi la racine, refusée (tout le disque, F6). */
const archivable = p => { if (!validPath(p)) return null; const n = posix.normalize(p).replace(/(.)\/+$/, '$1'); return n === '/' || n === '.' ? null : n; };

/* Éditeur de texte : fichiers jusqu'à 2 Mo, en UTF-8. Un fichier binaire est refusé avec un message clair
   (l'interface propose alors de le télécharger). L'enregistrement réécrit le fichier sur place : propriétaire,
   droits et liens sont conservés, comme avec nano ou vim. */
const EDIT_MAX = 2 * 1024 * 1024;
const mb = n => (n / 1048576).toFixed(n < 10485760 ? 1 : 0).replace('.', ',') + ' Mo';
function decodeText(buf) {
  if (buf.subarray(0, 8192).includes(0)) return null;            // octet nul : fichier binaire
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf); } catch { return null; }
}
async function readBody(req, max) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > max) return null; chunks.push(c); }
  return Buffer.concat(chunks);
}
const writeFile = (conn, p, data) => new Promise((ok, ko) => conn.writeFile(p, data, { flag: 'w' }, e => (e ? ko(e) : ok())));
const readFile = (conn, p) => new Promise((ok, ko) => conn.readFile(p, (e, b) => (e ? ko(e) : ok(b))));
// Version d'un fichier telle que vue par l'éditeur : sert à détecter une modification faite ailleurs entre-temps.
const version = st => `${st.mtime}:${st.size}`;

// Chaque route reçoit la machine et sa connexion SFTP ; les erreurs SFTP deviennent des messages lisibles.
const withSftp = handler => async ctx => {
  const host = findHost(ctx.params[0]);
  if (!host) return ctx.send(404);
  if (host.kind === 'rdp' || host.kind === 'vnc') return ctx.send(400, { error: 'Explorateur SFTP réservé aux serveurs SSH' });
  const where = p => `${host.name} ${p}`;
  return handler({ ...ctx, host, where, conn: await sftp.sftpFor(ctx.sid, host), ssh: () => sftp.sshFor(ctx.sid, host) });
};
const opts = { errors: e => sftp.errorMessage(e) };
const op = name => new RegExp(`^/api/sftp/([\\w-]+)/${name}$`);

module.exports = router => {
  router.get(op('list'), withSftp(async ({ send, q, conn }) => send(200, await sftp.list(conn, q.get('path')))), opts);

  // Recherche par nom dans le dossier et ses sous-dossiers (limitée en dossiers, résultats et durée ; arrêtée si la page part).
  router.get(op('search'), withSftp(async ({ res, send, q, conn, ssh }) => {
    const query = String(q.get('q') || '').trim(), p = q.get('path') || '.';
    if (!query || query.length > 100 || query.includes('/') || !validPath(p)) return send(400, { error: 'Saisissez un nom ou une partie de nom (sans « / »)' });
    let gone = false; res.on('close', () => { if (!res.writableEnded) gone = true; });   // page fermée ou recherche relancée
    send(200, await search.search(conn, ssh, p, query, { stop: () => gone, shallow: q.get('sub') === '0' }));   // sub=0 : sans les sous-dossiers
  }), opts);

  router.get(op('download'), withSftp(async ({ req, res, send, q, conn, where }) => {
    const p = q.get('path');
    if (!validPath(p)) return send(400, BAD_PATH);
    const st = await sftp.call(conn, 'stat', p);
    if (sftp.kind(st.mode) !== 'f') return send(400, { error: 'Seuls les fichiers peuvent être téléchargés' });
    const handle = await sftp.call(conn, 'open', p, 'r');   // ouvert avant de répondre : une erreur reste un message clair
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': st.size,
      'Content-Disposition': attachment(posix.basename(p)), 'Cache-Control': 'no-store' });
    audit(req, 'sftp : fichier téléchargé', where(p));
    return pipeline(conn.createReadStream(p, { handle, autoClose: true }), res).catch(() => res.destroy());
  }), opts);

  // Dossier (ou fichier) téléchargé en archive, produite à la volée sur la machine.
  router.get(op('archive'), withSftp(async ({ req, res, send, q, conn, ssh, where }) => {
    const p = archivable(q.get('path')), fmt = archives.FORMATS[q.get('format')];
    if (!p || !fmt) return send(400, BAD_ARCHIVE);
    await sftp.call(conn, 'stat', p);
    const shell = await ssh();
    await archives.exec(shell, archives.commands.check(fmt));
    if (q.get('check')) return send(200);              // vérification préalable : l'erreur s'affiche dans l'app
    const dir = posix.dirname(p), name = posix.basename(p);
    const stream = await archives.execStream(shell, archives.commands.stream(fmt, dir, name));
    stream.stderr.resume();
    res.writeHead(200, { 'Content-Type': fmt.type, 'Content-Disposition': attachment(name + fmt.ext), 'Cache-Control': 'no-store' });
    audit(req, 'sftp : archive téléchargée', where(p + fmt.ext));
    // Si la commande échoue en cours de route, la connexion est coupée : le navigateur signale un échec
    // au lieu d'enregistrer une archive tronquée comme si tout allait bien.
    let exit;
    stream.on('exit', code => { exit = code; });
    stream.on('close', code => ((code ?? exit) === 0 ? res.end() : res.destroy()));
    res.on('close', () => { if (!res.writableEnded) stream.close(); });
    stream.pipe(res, { end: false });
  }), opts);

  // Envoi d'un fichier : le corps de la requête est transmis tel quel, sans passer en mémoire.
  router.post(op('upload'), withSftp(async ({ req, send, q, conn, where }) => {
    const dir = q.get('dir'), name = q.get('name'), overwrite = q.get('overwrite') === '1';
    if (!validPath(dir) || !validName(name)) return send(400, { error: 'Nom de fichier invalide' });
    if (!req.headers['content-type']?.startsWith('application/octet-stream')) return send(415);
    const target = posix.join(dir, name);
    if (!overwrite && await sftp.call(conn, 'lstat', target).then(() => true, () => false))
      return send(409, { error: `${name} existe déjà` }, { Connection: 'close' });
    let opened = false;
    const ws = conn.createWriteStream(target, { flags: overwrite ? 'w' : 'wx' });
    ws.once('open', () => { opened = true; });
    const idleMs = Math.max(100, Number(process.env.UPLOAD_IDLE_TIMEOUT) || 60e3);
    let idle;
    const resetIdle = () => {
      clearTimeout(idle);
      idle = setTimeout(() => {
        const err = new Error('Délai d’inactivité dépassé');
        req.destroy(err);
        ws.destroy(err);
      }, idleMs);
    };
    resetIdle();
    const watch = new Transform({
      transform(chunk, _enc, cb) { resetIdle(); cb(null, chunk); },
    });
    ws.on('drain', resetIdle);
    try { await pipeline(req, watch, ws); }
    catch (e) { if (opened) conn.unlink(target, () => {}); throw e; }   // pas de fichier tronqué, sans jamais effacer un existant
    finally { clearTimeout(idle); ws.off('drain', resetIdle); }
    audit(req, 'sftp : fichier envoyé', where(target));
    send(201);
  }), { ...opts, raw: true });

  router.post(op('compress'), withSftp(async ({ req, send, body, conn, ssh, where }) => {
    const p = archivable(body.path), fmt = archives.FORMATS[body.format];
    if (!p || !fmt) return send(400, BAD_ARCHIVE);
    await sftp.call(conn, 'lstat', p);
    const dir = posix.dirname(p), name = posix.basename(p);
    const out = await sftp.freeName(conn, dir, name, fmt.ext);
    try { await archives.exec(await ssh(), archives.commands.compress(fmt, dir, name, out)); }
    catch (e) { await sftp.call(conn, 'unlink', out).catch(() => {}); throw e; }   // pas d'archive partielle
    audit(req, 'sftp : compressé', where(`${p} → ${out}`));
    send(201, { path: out });
  }), opts);

  router.post(op('extract'), withSftp(async ({ req, send, body, conn, ssh, where }) => {
    const p = body.path, m = validPath(p) && archives.EXTRACTABLE.exec(p);
    if (!m) return send(400, { error: 'Format d’archive non pris en charge' });
    const dir = posix.dirname(p), base = posix.basename(p).slice(0, -m[0].length) || 'archive';
    // Toujours dans un nouveau dossier : rien d'existant n'est écrasé.
    const dest = await sftp.freeName(conn, dir, base, '');
    await sftp.call(conn, 'mkdir', dest);
    try { await archives.exec(await ssh(), archives.commands.extract(m[1], p, dest)); }
    catch (e) {
      await sftp.call(conn, 'rmdir', dest).catch(() => {});   // dossier retiré s'il est resté vide
      throw /installé/.test(e.message) ? e : new Error('Impossible d’extraire : archive illisible ou corrompue');
    }
    audit(req, 'sftp : extrait', where(`${p} → ${dest}`));
    send(201, { path: dest });
  }), opts);

  router.get(op('read'), withSftp(async ({ send, q, conn }) => {
    const p = q.get('path');
    if (!validPath(p)) return send(400, BAD_PATH);
    const st = await sftp.call(conn, 'stat', p);
    if (sftp.kind(st.mode) !== 'f') return send(400, { error: 'Seuls les fichiers peuvent être ouverts dans l’éditeur' });
    if (st.size > EDIT_MAX) return send(413, { error: `Fichier trop gros pour l’éditeur (${mb(st.size)}, maximum 2 Mo) : téléchargez-le`, tooBig: true });
    const text = decodeText(await readFile(conn, p));
    if (text === null) return send(415, { error: 'Ce n’est pas un fichier texte (ou il n’est pas en UTF-8) : téléchargez-le', binary: true });
    send(200, { path: p, content: text, version: version(st), size: st.size, mode: st.mode & 0o7777 });
  }), opts);

  // Enregistrement : le texte arrive tel quel (pas de JSON), jusqu'à 4 Mo.
  router.post(op('save'), withSftp(async ({ req, send, q, conn, where }) => {
    const p = q.get('path'), expected = q.get('version'), force = q.get('force') === '1';
    if (!validPath(p)) return send(400, BAD_PATH);
    if (!req.headers['content-type']?.startsWith('text/plain')) return send(415);
    const slow = setTimeout(() => req.destroy(), 60e3);
    let body;
    try { body = await readBody(req, EDIT_MAX * 2); } finally { clearTimeout(slow); }
    if (body === null) return send(413, { error: 'Texte trop long (maximum 4 Mo)' }, { Connection: 'close' });   // reste du corps non lu
    if (decodeText(body) === null) return send(400, { error: 'Texte invalide' });
    const before = await sftp.call(conn, 'stat', p).catch(() => null);
    if (before && sftp.kind(before.mode) !== 'f') return send(400, { error: 'Ce chemin n’est pas un fichier' });
    if (!force && expected !== (before ? version(before) : 'absent'))
      return send(409, { error: before ? 'Le fichier a été modifié sur le serveur depuis son ouverture' : 'Le fichier a été supprimé ou déplacé entre-temps', conflict: true });
    await writeFile(conn, p, body);
    const st = await sftp.call(conn, 'stat', p);
    audit(req, 'sftp : fichier modifié', where(p));
    send(200, { version: version(st), size: st.size });
  }), { ...opts, raw: true });

  router.post(op('create'), withSftp(async ({ req, send, body, conn, where }) => {
    if (!validPath(body.path)) return send(400, BAD_PATH);
    if (await sftp.call(conn, 'lstat', body.path).then(() => true, () => false)) return send(409, { error: `${posix.basename(body.path)} existe déjà` });
    const handle = await sftp.call(conn, 'open', body.path, 'wx');
    await sftp.call(conn, 'close', handle);
    audit(req, 'sftp : fichier créé', where(body.path));
    send(201, { path: body.path });
  }), opts);

  router.post(op('mkdir'), withSftp(async ({ req, send, body, conn, where }) => {
    if (!validPath(body.path)) return send(400, BAD_PATH);
    await sftp.call(conn, 'mkdir', body.path);
    audit(req, 'sftp : dossier créé', where(body.path));
    send(201);
  }), opts);

  router.post(op('rename'), withSftp(async ({ req, send, body, conn, where }) => {
    if (!validPath(body.from) || !validPath(body.to)) return send(400, BAD_PATH);
    await sftp.call(conn, 'rename', body.from, body.to);
    audit(req, 'sftp : renommé', where(`${body.from} → ${body.to}`));
    send(200);
  }), opts);

  router.post(op('delete'), withSftp(async ({ req, send, body, conn, where }) => {
    if (!validPath(body.path) || body.path === '/') return send(400, BAD_PATH);
    const st = await sftp.call(conn, 'lstat', body.path);   // un lien est supprimé, pas sa cible
    await sftp.call(conn, sftp.kind(st.mode) === 'd' ? 'rmdir' : 'unlink', body.path);
    audit(req, 'sftp : supprimé', where(body.path));
    send(200);
  }), opts);
};
