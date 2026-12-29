'use strict';
/* Lance une vraie instance de CometSSH pour les tests : copie du code dans un dossier jetable (données vides),
   connexion en ancien mode (APP_PASSWORD), puis aide pour les appels d'API et les terminaux (WebSocket). */
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const WebSocket = require('ws');
const ROOT = path.resolve(__dirname, '..', '..');
const PASSWORD = 'mot-de-passe-de-test-42';

// Une instance de test laissée par un essai interrompu (Ctrl-C…) occuperait le port : on l'arrête. Uniquement les nôtres.
function stopLeftovers() {
  if (!fs.existsSync('/proc')) return;
  for (const pid of fs.readdirSync('/proc').filter(x => /^\d+$/.test(x))) {
    try { if (fs.readlinkSync(`/proc/${pid}/cwd`).startsWith(path.join(os.tmpdir(), 'cometssh-test-'))) process.kill(+pid); } catch {}
  }
}

// extraEnv : variables en plus (ex. NODE_EXTRA_CA_CERTS pour faire confiance au certificat d'un faux serveur HTTPS).
async function cometssh({ extraEnv = {} } = {}) {
  stopLeftovers(); await new Promise(r => setTimeout(r, 200));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-test-'));
  for (const f of ['src', 'public', 'server.js', 'package.json']) fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  const env = { PATH: process.env.PATH, MASTER_KEY: require('crypto').randomBytes(32).toString('hex'), APP_PASSWORD: PASSWORD, ...extraEnv };
  let proc, log = '', port = extraEnv.LISTEN_PORT ? Number(extraEnv.LISTEN_PORT) : 0, base = '';
  const launch = async () => {
    log = '';
    env.LISTEN_PORT = String(port);
    proc = spawn(process.execPath, ['server.js'], { cwd: dir, env });
    proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d);
    let m;
    for (let i = 0; i < 100 && !(m = /CometSSH sur le port (\d+)/.exec(log)); i++) {
      if (proc.exitCode !== null) throw new Error('CometSSH ne démarre pas :\n' + log);
      await new Promise(r => setTimeout(r, 100));
    }
    if (!m) throw new Error('CometSSH ne démarre pas :\n' + log);
    port = Number(m[1]);
    base = `http://127.0.0.1:${port}`;
  };
  const halt = async () => { if (proc.exitCode === null) { proc.kill(); await new Promise(r => proc.on('exit', r)); } };
  process.on('exit', () => proc?.kill());
  await launch();
  let cookie = '';
  const api = async (url, method = 'GET', body) => {
    // En cas d'échec réseau : la cause exacte et la fin du journal du serveur, pour comprendre sans deviner.
    /* Connexion gardée ouverte puis fermée par le serveur au même instant (inactivité de 5 s) : la requête n'est jamais partie
       (UND_ERR_SOCKET). Comme un navigateur, on la relance une fois sur une connexion neuve. */
    const send = () => fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Origin: base, Cookie: cookie }, body: body && JSON.stringify(body) });
    const r = await send().catch(e => { if (e.cause?.code === 'UND_ERR_SOCKET') { process.stderr.write(`RELANCE ${method} ${url}\n`); return send(); } throw e; })
      .catch(e => { throw new Error(`${method} ${url} : ${e.message} (${e.cause?.code || e.cause?.message || '?'}) ; serveur ${proc?.exitCode != null ? 'arrêté, code ' + proc.exitCode : 'en marche'} ; journal : ${log.slice(-400)}`); });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const data = await r.json().catch(() => null);
    return { status: r.status, data };
  };
  const login = async () => {
    const r = await api('/api/login', 'POST', { username: 'admin', password: PASSWORD });   // identifiant ignoré en ancien mode
    if (r.status !== 200) throw new Error('connexion à CometSSH impossible : ' + JSON.stringify(r));
  };
  await login();
  // Redémarre CometSSH sur les mêmes données ; edit(db) peut les modifier entre l'arrêt et le redémarrage.
  const restart = async (edit, { relogin = true } = {}) => {
    await halt();
    if (edit) { const f = path.join(dir, 'data', 'db.json'); const db = JSON.parse(fs.readFileSync(f, 'utf8')); edit(db); fs.writeFileSync(f, JSON.stringify(db)); }
    await launch(); if (relogin) await login();
  };

  // Ouvre un terminal comme le navigateur ; renvoie de quoi taper, lire la sortie et attendre un texte.
  const terminal = (hostId, params = {}) => new Promise((ok, ko) => {
    const q = new URLSearchParams({ host: hostId, cols: 120, rows: 30, ...params });
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?${q}`, { headers: { Origin: base, Cookie: cookie } });
    const t = { out: '', ws, closed: false,
      // Comme un utilisateur : attendre l'invite du shell avant de taper (sinon la frappe part avant que le shell existe).
      type: async d => { await t.wait(/\$ /); ws.send(JSON.stringify({ t: 'd', d })); },
      wait: async (re, ms = 5000) => {
        for (let i = 0; i < ms / 50; i++) { if (re.test(t.out)) return true; if (t.closed) break; await new Promise(r => setTimeout(r, 50)); }
        return re.test(t.out);
      },
      close: () => ws.close(4000) };
    ws.on('message', (d, bin) => { if (bin) t.out += d.toString(); else try { const m = JSON.parse(d); if (m.t === 'id') { t.id = m.id; t.resumed = m.resumed; } } catch {} });
    ws.on('close', () => { t.closed = true; });
    ws.on('open', () => ok(t)); ws.on('error', ko);
  });
  const stop = async () => { await halt(); fs.rmSync(dir, { recursive: true, force: true }); };
  // Crée le compte administrateur « admin » (même mot de passe), comme Paramètres › Compte : la connexion passe alors par scrypt.
  const createAccount = async () => {
    const r = await api('/api/account', 'PUT', { username: 'admin', password: PASSWORD, current: PASSWORD });
    if (r.status !== 200) throw new Error('création du compte impossible : ' + JSON.stringify(r));
  };
  return { api, terminal, stop, restart, createAccount, log: () => log, dir, cookie: () => cookie, masterKey: env.MASTER_KEY, password: env.APP_PASSWORD, port, base };
}
module.exports = { cometssh };
