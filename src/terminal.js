'use strict';
// Terminaux : WebSocket ↔ shell SSH, avec contrôle de débit et détection des connexions mortes.
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { sq, validCwd } = require('./util');
const { clientIp, hostAllowed, sameOrigin } = require('./net');
const { unsealHost, record, findHost } = require('./store');
const { Client, connect, NO_FP, sameTarget } = require('./ssh');
const sessions = require('./sessions');

const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
const notice = msg => Buffer.from(`\r\n\x1b[33m${msg}\x1b[0m\r\n`);

/* Un shell SSH survit à sa page : rechargement (F5), coupure réseau brève, veille du téléphone.
   Détaché, il reste ouvert GRACE, garde ses dernières sorties (BUFFER) et se laisse reprendre par la même
   session web avec son identifiant. Fermer l'onglet du terminal, se déconnecter ou la fin de session le ferment
   aussitôt. */
const GRACE = 2 * 60 * 1000, BUFFER = 512 * 1024, MAX_PER_SESSION = 30;
const shells = new Map();                     // id → shell

// Fin de session web : ses terminaux affichent le motif puis se ferment.
sessions.onEnd((sid, why) => { for (const sh of [...shells.values()]) if (sh.sid === sid) kill(sh, why); });

// Connexions mortes (Wi-Fi coupé, veille) : ping toutes les 30 s, fermeture si pas de réponse au suivant.
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
}, 30000).unref();

function attach(server) {
  server.on('upgrade', (req, socket, head) => {
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { return socket.destroy(); }
    if (url.pathname !== '/ws') return;
    const host = findHost(url.searchParams.get('host'));
    if (!req.headers.origin || !hostAllowed(req) || !sameOrigin(req) || !sessions.authed(req) || !host || host.kind === 'rdp' || host.kind === 'vnc')
      return socket.destroy();
    wss.handleUpgrade(req, socket, head, ws => terminal(ws, req, host, url.searchParams));
  });
}

const connectHooks = [];
const onConnect = fn => connectHooks.push(fn);   // une page (re)vient : utilisé par src/leave.js

const clamp = (v, fallback, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback; };

function terminal(ws, req, host, q) {
  const sid = sessions.token(req);
  for (const fn of connectHooks) fn(sid);
  ws.alive = true; ws.on('pong', () => { ws.alive = true; });
  // Reprise : seulement un shell de cette même session web, vers cette même machine.
  const old = shells.get(q.get('resume'));
  if (old && old.sid === sid && old.host.id === host.id && !old.dead) return plug(old, ws, Math.max(0, +q.get('since') || 0), true);
  if ([...shells.values()].filter(x => x.sid === sid).length >= MAX_PER_SESSION) {
    ws.send(notice('Trop de terminaux ouverts : fermez-en avant d’en ouvrir un autre.')); return ws.close();
  }
  const sh = { id: crypto.randomBytes(18).toString('base64url'), sid, host,
    target: { address: host.address, port: host.port, username: host.username, fp: host.fp || '' },
    ip: clientIp(req), ssh: new Client(), stream: null,
    size: { cols: clamp(q.get('cols'), 80, 1000), rows: clamp(q.get('rows'), 24, 500) }, chunks: [], kept: 0, total: 0, ws: null, timer: null, dead: false };
  shells.set(sh.id, sh);
  plug(sh, ws, 0, false);
  start(sh, q);
}

// Sortie du shell : gardée pour une reprise, et envoyée à la page si elle est là.
function output(sh, d) {
  const b = Buffer.from(d);
  sh.chunks.push(b); sh.kept += b.length; sh.total += b.length;
  while (sh.kept > BUFFER && sh.chunks.length > 1) sh.kept -= sh.chunks.shift().length;
  send(sh, b);
}
/* Contrôle de débit : si le navigateur ne suit pas (commande très bavarde, réseau lent), on met le flux SSH
   en pause au-delà de 1 Mo en attente, et on reprend sous 256 Ko. Le serveur distant ralentit de lui-même.
   Sans page attachée, le flux continue : seules les dernières sorties sont gardées. */
function send(sh, b) {
  const ws = sh.ws;
  if (!ws || ws.readyState !== 1) return;
  ws.pending = (ws.pending || 0) + b.length;
  ws.send(b, () => {
    ws.pending -= b.length;
    if (sh.paused && ws.pending < 1 << 18) { sh.paused = false; sh.stream?.resume(); }
  });
  if (!sh.paused && sh.stream && ws.pending > 1 << 20) { sh.paused = true; sh.stream.pause(); }
}

// Attache une page au shell ; « since » = octets déjà reçus par cette page (0 après un rechargement).
function plug(sh, ws, since, resumed) {
  clearTimeout(sh.timer); sh.timer = null;
  if (sh.ws && sh.ws !== ws) { sh.ws.detached = true; sh.ws.close(4001, 'Repris ailleurs'); }
  sh.ws = ws;
  if (sh.paused) { sh.paused = false; sh.stream?.resume(); }
  /* Messages texte = contrôle ; binaires = sortie du shell. La page compte les octets binaires reçus (« since »),
     d'où l'absence de tout autre octet binaire hors de la sortie gardée. */
  const first = sh.total - sh.kept;
  ws.send(JSON.stringify({ t: 'id', id: sh.id, resumed, gap: resumed && since > 0 && since < first }));
  if (resumed && since < sh.total) send(sh, Buffer.concat(sh.chunks).subarray(Math.max(0, since - first)));
  ws.on('message', raw => {
    try {
      const m = JSON.parse(raw);
      if (m.t === 'd' && typeof m.d === 'string') {
        if (!sessions.touch(sh.sid)) return kill(sh, 'Session expirée : reconnectez-vous');   // ne prolonge pas une session déjà expirée
        sh.stream?.write(m.d);
      }
      if (m.t === 'pw') {
        if (!sessions.touch(sh.sid)) return kill(sh, 'Session expirée : reconnectez-vous');
        const reply = obj => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };
        const now = Date.now();
        if (sh.lastPwAt && now - sh.lastPwAt < 1000) return reply({ t: 'pw-err', msg: 'Patientez une seconde avant de réessayer' });
        if (!sh.stream) return reply({ t: 'pw-err', msg: 'Terminal déconnecté : reconnectez-le d’abord' });
        const fresh = findHost(sh.host.id);
        if (!fresh || !sameTarget(fresh, sh.target) || !sh.target.fp || fresh.fp !== sh.target.fp)
          return reply({ t: 'pw-err', msg: 'Serveur modifié depuis l’ouverture : reconnectez le terminal' });
        let pw = '', kind = 'ssh';
        try {
          const s = unsealHost(fresh);
          if (s.sudoPassword) { pw = s.sudoPassword; kind = 'sudo'; }
          else if (s.password) { pw = s.password; kind = 'ssh'; }
        } catch {}
        if (!pw) return reply({ t: 'pw-err', msg: 'Aucun mot de passe enregistré pour ce serveur' });
        sh.lastPwAt = now;
        sh.stream.write(pw + '\r');
        record(`mot de passe ${kind} collé`, sh.host.name, sh.ip);
        reply({ t: 'pw-ok', kind });
      }
      if (m.t === 'r') {
        const cols = clamp(m.c, 0, 1000), rows = clamp(m.r, 0, 500);   // valeurs absurdes bornées
        if (cols && rows) { sh.size = { cols, rows }; sh.stream?.setWindow(rows, cols, 0, 0); }
      }
    } catch {}
  });
  ws.on('close', code => {
    if (sh.ws !== ws) return;                                     // déjà remplacée par une autre page
    sh.ws = null;
    if (code === 4000 || sh.dead) return kill(sh);                // onglet fermé volontairement
    sh.timer = setTimeout(() => kill(sh), GRACE);                 // rechargement, coupure : on attend la reprise
    sh.timer.unref?.();
  });
}

function kill(sh, why = '') {
  if (sh.dead && !shells.has(sh.id)) return;
  sh.dead = true; clearTimeout(sh.timer); shells.delete(sh.id);
  if (sh.ws?.readyState === 1) { if (why) sh.ws.send(notice(why)); sh.ws.close(); }
  sh.ssh.end();
  if (sh.opened) { sh.opened = false; record('session fermée', sh.host.name, sh.ip); }
}

function start(sh, q) {
  const { ssh, host } = sh;
  const end = msg => { output(sh, notice(msg)); sh.dead = true; sh.ws?.close(); if (!sh.ws) kill(sh); };
  const pty = () => ({ term: 'xterm-256color', ...sh.size });
  // Branche le flux du shell sur la page. onQuickFail : appelé si le shell s'arrête aussitôt en erreur (voir openHere).
  const plugStream = (s, onQuickFail) => {
    sh.stream = s;
    if (!sh.opened) { sh.opened = true; record('session ouverte', host.name, sh.ip); }
    s.on('data', d => output(sh, d)).stderr.on('data', d => output(sh, d));
    const t0 = Date.now(); let code = null;
    s.on('exit', c => { code = c; });
    s.on('close', () => {
      if (onQuickFail && !sh.dead && code !== 0 && Date.now() - t0 < 3000) { sh.stream = null; return onQuickFail(); }
      end('Session terminée');
    });
  };
  const openShell = () => ssh.shell(pty(), (err, s) => err ? end(err.message) : plugStream(s));
  /* « Ouvrir un terminal ici » : le shell est lancé directement dans le dossier (cd puis exec du shell du compte), au lieu de
     taper « cd » dans le terminal. Taper un nom de dossier serait dangereux : le terminal interprète les caractères de
     contrôle même entre apostrophes (Ctrl-U efface la ligne, la suite du nom s'exécuterait). Passé ainsi, le nom n'est lu que
     par le shell, où sq() le protège. Dossier introuvable : « cd » le dit, et le shell s'ouvre dans le dossier personnel.
     Serveur sans commandes directes (routeur, Windows…) : terminal normal. */
  const fallback = why => { output(sh, notice(why)); openShell(); };
  const openHere = cwd => ssh.exec(`cd -- ${sq(cwd)}; exec "$SHELL" -l`, { pty: pty() }, (err, s) => {
    if (err) return fallback('Ce serveur n’ouvre pas directement un dossier : terminal ouvert dans le dossier personnel.');
    plugStream(s, () => fallback('Impossible d’ouvrir ce dossier directement : terminal ouvert dans le dossier personnel.'));
  });
  ssh.on('ready', () => {
    const cwd = q.get('cwd');
    if (cwd && validCwd(cwd)) return openHere(cwd);
    if (cwd) output(sh, notice('Ce nom de dossier contient des caractères invisibles : par sécurité, le terminal s’ouvre dans le dossier personnel.'));
    openShell();
  });
  ssh.on('error', e => end('Erreur SSH : ' + e.message));
  ssh.on('close', () => { sh.dead = true; sh.ws?.close(); if (!sh.ws) kill(sh); });
  // Empreinte jamais confirmée : aucune connexion, les identifiants enregistrés ne partent pas (voir src/ssh.js).
  if (!host.fp) return end(NO_FP);
  try {
    connect(ssh, host, unsealHost(host), fp => {
      if (host.fp !== fp) {
        output(sh, `\r\nALERTE : l'empreinte du serveur a changé (${fp}). Connexion refusée, rien n'a été envoyé.\r\n`
          + `Si vous n'avez pas réinstallé ce serveur, quelqu'un se fait peut-être passer pour lui.\r\n`
          + `Sinon : « Modifier » le serveur, puis « Vérifier l'empreinte » (comparez-la sur le serveur lui-même avant de l'accepter).\r\n`);
        record('empreinte changée', host.name, sh.ip);
      }
      return host.fp === fp;
    }, { keepaliveInterval: 15000 }).catch(e => end(e.message));
  } catch (e) { end('Connexion impossible : ' + e.message); }
}

// Arrêt de CometSSH : chaque terminal est prévenu avant d'être fermé.
function closeAll() {
  for (const sh of [...shells.values()]) { sh.dead = true; clearTimeout(sh.timer); sh.ssh.end(); }
  for (const ws of wss.clients) {
    if (ws.readyState === 1) ws.send(notice('CometSSH redémarre : reconnectez-vous dans un instant.'));
    ws.close(1012, 'Redémarrage');
  }
}

const count = () => [...shells.values()].filter(sh => !sh.dead).length;
// Terminaux de cette session restés sans page (application fermée) : fermés tout de suite.
function closeDetached(sid, why) {
  for (const sh of [...shells.values()]) if (sh.sid === sid && !sh.ws) kill(sh, why);
}
module.exports = { attach, closeAll, closeDetached, onConnect, count };
