'use strict';
/* Recherche de fichiers par nom dans un dossier et tous ses sous-dossiers.
   D'abord avec « find » lancé sur la machine (quelques secondes pour un disque entier), sinon dossier par dossier
   par SFTP (plus lent, mais sans rien demander au serveur : BusyBox, Windows, exec refusé…).
   Mêmes règles dans les deux cas : sans accents ni majuscules, jokers * et ?, liens non suivis, dossiers système et
   couches internes de Docker ignorés, arrêt après 300 résultats ou 15 secondes. */
const posix = require('path').posix;
const { sq } = require('./util');
const sftp = require('./sftp');

// Dossiers ignorés : système (virtuels) et copies internes des images Docker (des milliers de doublons sans intérêt).
const SKIP = ['/proc', '/sys', '/dev', '/run', '/var/lib/docker/overlay2', '/var/lib/containerd'];
const skipFor = root => SKIP.filter(x => !(root === x || root.startsWith(x + '/')));

// « reglages » → motif find « *r[eéèêëEÉÈÊË]gl[aàáâäãåAÀÁÂÄÃÅ]g[eé…]s* » : trouve aussi « Réglages ».
const ACCENTS = { a: 'àáâäãå', c: 'ç', e: 'éèêë', i: 'îïìí', o: 'ôöòóõ', u: 'ùúûü', y: 'ÿý', n: 'ñ' };
function globFor(query) {
  const q = sftp.fold(query.trim());
  const body = [...q].map(c => {
    if (c === '*' || c === '?') return c;
    if ('[]\\'.includes(c)) return '\\' + c;
    const v = ACCENTS[c];
    return v ? `[${c}${v}${(c + v).toUpperCase()}]` : c;
  }).join('');
  return /[*?]/.test(q) ? body : `*${body}*`;
}

const NOFIND = '__NOFIND__';
function findCommand(root, query, ms, shallow = false) {
  const prune = skipFor(root).map(p => `-path ${sq(p)}`).join(' -o ');
  return [
    // find GNU (avec -printf) requis ; sinon on passe par SFTP.
    `{ command -v find >/dev/null 2>&1 && find / -maxdepth 0 -printf '' >/dev/null 2>&1; } || { echo ${NOFIND} >&2; exit 127; }`,
    `T=; command -v timeout >/dev/null 2>&1 && T='timeout ${Math.ceil(ms / 1000)}'`,
    `LC_ALL=C.UTF-8 $T find ${sq(root)} -mindepth 1 ${shallow ? '-maxdepth 1 ' : ''}${prune ? `\\( ${prune} \\) -prune -o` : ''} -iname ${sq(globFor(query))} -printf '%y\\t%s\\t%T@\\t%m\\t%p\\0' 2>&1 >&3 3>&- | grep -c 'Permission denied' >&2; exit 0`,
  ].join('\n');
}

function viaFind(ssh, root, query, { maxResults = 300, ms = 15000, stop = () => false, shallow = false } = {}) {
  const test = sftp.nameTest(query), started = Date.now(), results = [];
  // Descripteur 3 : la sortie de find ; ses erreurs passent dans « grep -c » qui ne renvoie que leur nombre.
  const cmd = `exec 3>&1\n${findCommand(root, query, ms, shallow)}`;
  return new Promise((resolve, reject) => ssh.exec(cmd, (err, stream) => {
    if (err) return reject(err);
    let buf = Buffer.alloc(0), errOut = '', why = null, exit;
    const end = reason => { why ??= reason; try { stream.close(); } catch {} };
    const timer = setTimeout(() => end('time'), ms + 3000);          // filet si « timeout » manque sur la machine
    const poll = setInterval(() => { if (stop()) end('stopped'); }, 200);
    const add = rec => {
      const parts = rec.split('\t');
      if (parts.length < 5) return;
      const [y, size, mtime, mode] = parts, full = parts.slice(4).join('\t'), name = posix.basename(full);
      if (!test(name)) return;                                        // motif find plus large : on garde la règle exacte
      results.push({ path: full, name, dir: posix.dirname(full), type: y === 'd' ? 'd' : y === 'l' ? 'l' : 'f',
        size: +size || 0, mtime: Math.floor(+mtime) || 0, mode: parseInt(mode, 8) & 0o7777 });
      if (results.length >= maxResults) end('results');
    };
    stream.on('data', d => {
      if (why) return;
      buf = buf.length ? Buffer.concat([buf, d]) : d;
      for (let i; !why && (i = buf.indexOf(0)) >= 0; buf = buf.subarray(i + 1)) add(buf.subarray(0, i).toString());
      if (buf.length > 65536) buf = Buffer.alloc(0);                 // ligne aberrante : ignorée
    });
    stream.stderr.on('data', d => { errOut = (errOut + d).slice(-2000); });
    stream.on('exit', code => { exit = code; });
    stream.on('close', code => {
      clearTimeout(timer); clearInterval(poll);
      code ??= exit;
      if (errOut.includes(NOFIND) || (code && !results.length && !why)) return reject(Object.assign(new Error('find indisponible'), { fallback: true }));
      const denied = +(/(\d+)\s*$/.exec(errOut.trim())?.[1] || 0);
      if (!why && Date.now() - started >= ms - 300) why = 'time';      // « timeout » a arrêté find
      resolve({ results, denied, why });
    });
  }));
}

// Classement : nom exact d'abord (« srv » avant « srv-backup »), puis nom qui commence par le texte, puis dossiers avant
// fichiers, puis les moins profonds. Les jokers (*.conf) gardent simplement dossiers puis profondeur.
function orderFor(query) {
  const q = sftp.fold(query.trim()), plain = !/[*?]/.test(q);
  const rank = e => { if (!plain) return 2; const n = sftp.fold(e.name); return n === q ? 0 : n.startsWith(q) ? 1 : 2; };
  return (a, b) => rank(a) - rank(b) || (b.type === 'd') - (a.type === 'd') || a.path.split('/').length - b.path.split('/').length
    || a.path.localeCompare(b.path, 'fr');
}

async function search(conn, ssh, dir, query, opts = {}) {
  const root = await sftp.call(conn, 'realpath', dir || '.');
  if (sftp.kind((await sftp.call(conn, 'stat', root)).mode) !== 'd') throw new Error('La recherche se lance depuis un dossier');
  const started = Date.now();
  try {
    const r = await viaFind(await ssh(), root, query, opts);
    r.results.sort(orderFor(query));
    return { path: root, query, shallow: !!opts.shallow, results: r.results, dirs: null, denied: r.denied, engine: 'find',
      truncated: r.why && r.why !== 'stopped' ? r.why : null, ms: Date.now() - started };
  } catch {
    const r = await sftp.search(conn, root, query, { ...opts, skip: skipFor(root), ...(opts.shallow ? { maxDepth: 0 } : {}) });
    r.results.sort(orderFor(query));
    return { ...r, shallow: !!opts.shallow, engine: 'sftp' };
  }
}

module.exports = { search, globFor, findCommand, SKIP };
