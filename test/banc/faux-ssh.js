'use strict';
/* Faux serveur SSH pour les tests, fidèle à OpenSSH sur ce qui compte ici :
   - « shell » : un vrai bash interactif dans un vrai terminal (pty) ;
   - « exec » avec pty : la commande passée au shell du compte (bash -c), dans un pty, avec SHELL défini ;
   - « exec » sans pty : la commande seule.
   Mot de passe : « secret ». Options : refuseExec, le serveur refuse les exec (comme certains routeurs) ;
   sansShell, SHELL vide (le lancement direct du shell échoue aussitôt). */
const { Server, utils } = require('ssh2');
const { spawn } = require('child_process');
const path = require('path'), fs = require('fs');

// SFTP réduit au nécessaire pour lister un dossier (realpath, opendir, readdir, close).
const { STATUS_CODE } = utils.sftp;
function sftpMinimal(sftp) {
  const handles = new Map(); let n = 0;
  sftp.on('REALPATH', (id, p) => sftp.name(id, [{ filename: path.resolve('/', p === '.' ? '/' : p), longname: '', attrs: {} }]));
  sftp.on('OPENDIR', (id, p) => {
    try { const list = fs.readdirSync(p, { withFileTypes: true }); const h = Buffer.from(String(++n)); handles.set(h.toString(), { p, list, sent: false }); sftp.handle(id, h); }
    catch { sftp.status(id, STATUS_CODE.NO_SUCH_FILE); }
  });
  sftp.on('READDIR', (id, h) => {
    const d = handles.get(h.toString()); if (!d) return sftp.status(id, STATUS_CODE.FAILURE);
    if (d.sent) return sftp.status(id, STATUS_CODE.EOF);
    d.sent = true;
    sftp.name(id, d.list.map(e => { const st = fs.lstatSync(path.join(d.p, e.name)); return { filename: e.name, longname: e.name, attrs: { mode: st.mode, size: st.size, uid: 0, gid: 0, atime: 0, mtime: Math.floor(st.mtimeMs / 1000) } }; }));
  });
  sftp.on('CLOSE', (id, h) => { handles.delete(h.toString()); sftp.status(id, STATUS_CODE.OK); });
  sftp.on('STAT', (id) => sftp.status(id, STATUS_CODE.NO_SUCH_FILE));
}

function fauxSsh({ home, refuseExec = false, sansShell = false }) {
  const shellPath = path.join(home, '.shell-test');
  fs.writeFileSync(shellPath, `#!/bin/bash\nexport PS1='$ '\nexec /bin/bash --norc --noprofile -i\n`, { mode: 0o755 });
  const env = { HOME: home, SHELL: sansShell ? '' : shellPath, PATH: process.env.PATH, LANG: 'C.UTF-8', TERM: 'xterm-256color' };
  const PTY = path.join(__dirname, 'shell-reel.py');
  const run = (argv, withPty, st) => {
    const p = spawn(withPty ? 'python3' : argv[0], withPty ? ['-I', PTY, ...argv] : argv.slice(1), { cwd: home, env });
    st.pipe(p.stdin); p.stdout.pipe(st, { end: false }); p.stderr.pipe(st.stderr, { end: false });
    p.on('close', code => { try { st.exit(code ?? 1); st.end(); } catch {} });
    st.on('close', () => p.kill('SIGKILL'));
  };
  // ssh2 rate environ une clé sur 200 (illisible) : on en tire une autre, sinon le faux serveur ne démarre pas.
  let hostKey; do hostKey = utils.generateKeyPairSync('ed25519').private; while (utils.parseKey(hostKey) instanceof Error);
  const server = new Server({ hostKeys: [hostKey] }, c => {
    // Chaque tentative est notée : on vérifie ainsi qu'un mot de passe n'a jamais été envoyé à un faux serveur.
    c.on('authentication', ctx => {
      server.auths.push({ method: ctx.method, password: ctx.password ?? null });
      ctx.method === 'password' && ctx.password === 'secret' ? ctx.accept() : ctx.reject(['password']);
    });
    c.on('ready', () => c.on('session', accept => {
      const s = accept(); let pty = false;
      s.on('pty', (ok) => { pty = true; ok?.(); });
      s.on('window-change', ok => ok?.());
      s.on('env', ok => ok?.());
      s.on('shell', ok => run([shellPath, '-l'], true, ok()));
      s.on('sftp', ok => sftpMinimal(ok()));
      s.on('exec', (ok, no, info) => {
        server.execs.push(info.command);
        if (refuseExec) return no();
        run(pty ? ['/bin/bash', '--norc', '--noprofile', '-c', info.command] : ['/bin/sh', '-c', info.command], pty, ok());
      });
    }));
    c.on('error', () => {});
  });
  server.execs = []; server.auths = [];
  server.passwords = () => server.auths.filter(a => a.password).map(a => a.password);
  return new Promise(ok => server.listen(0, () => ok(server)));
}
module.exports = { fauxSsh };
