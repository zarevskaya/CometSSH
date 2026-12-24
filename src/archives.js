'use strict';
/* Commandes distantes pour les archives (zip, tar.gz), lancées sur la machine via SSH.
   Tout nom passe par sq() (apostrophes) ; « ./ » devant évite qu'un nom en « -x » soit lu comme une option. */
const posix = require('path').posix;
const { sq } = require('./util');

// Préfixe « ./ » sur tout chemin relatif : évite à la fois les options « -x » et les noms « hote:fichier » lus comme distants par tar.
const arg = s => sq(s.startsWith('/') || s.startsWith('./') ? s : './' + s);
const has = tool => `command -v ${tool} >/dev/null 2>&1`;
const need = tool => `{ ${has(tool)} || { echo "__MISSING__ ${tool}" >&2; exit 127; }; }`;
// zip / unzip ne sont pas installés par défaut sur beaucoup de distributions : python3 (presque toujours là) prend le relais.
const needZip = `{ ${has('zip')} || ${has('python3')} || { echo "__MISSING__ zip" >&2; exit 127; }; }`;
// Écrit directement sur sys.stdout : « /dev/stdout » ne s'ouvre pas quand la sortie est un socket (cas d'OpenSSH).
// Un lien symbolique est gardé comme lien, jamais suivi (comme zip -y) : un lien vers un dossier parent ne boucle pas (F6).
const PY_ZIP = `import os, sys, zipfile
def add(z, path, name):
    if os.path.islink(path):
        i = zipfile.ZipInfo(name); i.create_system = 3; i.external_attr = 0o120777 << 16
        z.writestr(i, os.readlink(path))
    elif os.path.isfile(path): z.write(path, name, zipfile.ZIP_DEFLATED)
    elif os.path.isdir(path):
        z.write(path, name)
        for n in sorted(os.listdir(path)): add(z, os.path.join(path, n), name + "/" + n)
out = sys.stdout.buffer if sys.argv[1] == "-" else sys.argv[1]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    add(z, sys.argv[2], os.path.basename(sys.argv[2]))`;
const zipTo = (out, name) => `if ${has('zip')}; then zip -r -q -y ${out} ${sq('./' + name)}; `
  + `elif ${has('python3')}; then python3 -c ${sq(PY_ZIP)} ${out} ${sq('./' + name)}; `
  + `else echo "__MISSING__ zip" >&2; exit 127; fi`;
const unzipTo = (file, dest) => `if ${has('unzip')}; then unzip -q -n ${file} -d ${dest}; `
  + `elif ${has('python3')}; then python3 -m zipfile -e ${file} ${dest}; `
  + `else echo "__MISSING__ unzip" >&2; exit 127; fi`;

const HOW_TO = { zip: 'installez-le (sudo apt install zip) ou choisissez le format .tar.gz', unzip: 'installez-le (sudo apt install unzip)' };
const FORMATS = { zip: { ext: '.zip', tool: 'zip', type: 'application/zip' }, 'tar.gz': { ext: '.tar.gz', tool: 'tar', type: 'application/gzip' } };
const EXTRACTABLE = /\.(zip|tar\.gz|tgz|tar\.xz|txz|tar\.bz2|tbz2?|tar)$/i;

// Commandes prêtes à lancer pour chaque opération.
const commands = {
  check: fmt => fmt.tool === 'zip' ? needZip : need('tar'),
  // Archive écrite sur la sortie standard (téléchargement à la volée).
  stream: (fmt, dir, name) => fmt.tool === 'zip' ? `cd -- ${sq(dir)} && ${zipTo('-', name)}` : `tar -czf - -C ${sq(dir)} ${sq('./' + name)}`,
  compress: (fmt, dir, name, out) => fmt.tool === 'zip'
    ? `cd -- ${sq(dir)} && ${zipTo(sq('./' + posix.basename(out)), name)}`
    : `${need('tar')} && tar -czf ${arg(out)} -C ${sq(dir)} ${sq('./' + name)}`,
  extract: (kind, file, dest) => /zip$/i.test(kind) ? unzipTo(arg(file), arg(dest)) : `${need('tar')} && tar -xf ${arg(file)} -C ${arg(dest)}`,
};

function execError(errOut, code) {
  const missing = /__MISSING__ (\w+)/.exec(errOut)?.[1];
  if (missing) return new Error(`« ${missing} » n’est pas installé sur le serveur${HOW_TO[missing] ? ' : ' + HOW_TO[missing] : ''}`);
  const last = errOut.trim().split('\n').filter(Boolean).pop();
  return new Error(last ? last.slice(0, 300) : `La commande a échoué (code ${code})`);
}
// Lance une commande et attend sa fin ; rejette avec un message lisible si elle échoue.
function exec(ssh, cmd, timeoutMs = Number(process.env.ARCHIVE_EXEC_TIMEOUT) || 300e3) {
  return new Promise((resolve, reject) => {
    let errOut = '', exit, done = false, stream;
    const finish = fn => { if (done) return; done = true; clearTimeout(timer); fn(); };
    const timer = setTimeout(() => finish(() => {
      try { stream?.close?.(); } catch {}
      try { stream?.destroy?.(); } catch {}
      reject(new Error('Délai d’exécution dépassé'));
    }), timeoutMs);
    ssh.exec(cmd, (err, s) => {
      if (err) return finish(() => reject(err));
      if (done) { try { s.close(); } catch {} return; }
      stream = s;
      stream.resume();
      stream.stderr.on('data', d => { errOut = (errOut + d).slice(-8000); });
      stream.on('exit', code => { exit = code; });
      stream.on('error', e => finish(() => reject(e)));
      stream.on('close', code => { code ??= exit; finish(() => code === 0 ? resolve() : reject(execError(errOut, code))); });
    });
  });
}
// Lance une commande et renvoie son flux de sortie (archive produite à la volée).
const execStream = (ssh, cmd) => new Promise((ok, ko) => ssh.exec(cmd, (e, s) => e ? ko(e) : ok(s)));

module.exports = { FORMATS, EXTRACTABLE, commands, exec, execStream };
