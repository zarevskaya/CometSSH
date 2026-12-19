'use strict';
/* Commandes enregistrées : { id, name, cmd }, gardées dans db.settings.commands (elles partent ainsi dans la sauvegarde,
   avec les réglages). Une commande tient sur une ligne, sans caractère de contrôle : tapée dans un terminal, elle ne peut
   ni s'exécuter toute seule (pas de retour à la ligne) ni piéger l'affichage (pas de séquence d'échappement).
   Lancement sur plusieurs serveurs : une connexion SSH par serveur, ouverte puis refermée, sans terminal (pty). Une commande
   qui attend une saisie (mot de passe sudo, question) ne peut donc pas aboutir : c'est expliqué dans le résultat. */
const crypto = require('crypto');
const { Client, connect, hasCredential, NO_FP } = require('./ssh');
const { unsealHost } = require('./store');
const { validId } = require('./util');

const MAX = 200, NAME_MAX = 60, CMD_MAX = 2000, OUT_MAX = 64 * 1024, PARALLEL = 4;
const CTRL = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/;
const okName = v => typeof v === 'string' && v.trim().length > 0 && v.length <= NAME_MAX && !CTRL.test(v);
const okCmd = v => typeof v === 'string' && v.trim().length > 0 && v.length <= CMD_MAX && !/[\x00-\x08\x0a-\x1f\x7f-\x9f\u2028\u2029]/.test(v);   // tabulation permise

function check(b) {
  if (!okName(b?.name)) return { error: `Nom : de 1 à ${NAME_MAX} caractères, sans caractère spécial`, field: 'name' };
  if (!okCmd(b?.cmd)) return { error: `Commande : une seule ligne, ${CMD_MAX} caractères au plus`, field: 'cmd' };
  return { value: { name: b.name.trim(), cmd: b.cmd.trim() } };
}
// Liste lue dans un fichier de sauvegarde : tout est vérifié, sinon refusée en bloc (undefined).
function clean(v) {
  if (!Array.isArray(v) || v.length > MAX) return undefined;
  const out = [], seen = new Set();
  for (const c of v) {
    if (!c || typeof c !== 'object' || !validId(c.id) || seen.has(c.id) || !okName(c.name) || !okCmd(c.cmd)) return undefined;
    seen.add(c.id); out.push({ id: c.id, name: c.name, cmd: c.cmd });
  }
  return out;
}
const newId = () => crypto.randomUUID();

// sudo (ou autre) qui attend un mot de passe sans terminal : message clair.
const SUDO = /sudo: (a terminal is required|a password is required|no tty present)|sudo: il est nécessaire|askpass/i;
const hintFor = out => SUDO.test(out) ? 'Cette commande demande un mot de passe (sudo) : lancez-la plutôt dans un terminal, où vous pourrez le taper.' : null;

function runOn(host, cmd, timeout = 120e3) {
  return new Promise(resolve => {
    let secret;
    try { secret = unsealHost(host); } catch { secret = {}; }
    if (!host.fp) return resolve({ ok: false, error: NO_FP });
    if (!hasCredential(secret)) return resolve({ ok: false, error: 'Aucun mot de passe ni clé enregistrés pour ce serveur' });
    const ssh = new Client(), chunks = [];
    let size = 0, truncated = false, done = false, badFp = false;
    const t0 = Date.now();
    const finish = r => {
      if (done) return; done = true; clearTimeout(timer); ssh.end();
      const output = Buffer.concat(chunks).toString('utf8');
      resolve({ ...r, output, truncated, ms: Date.now() - t0, ...(r.ok !== false || output ? { hint: hintFor(output) } : {}) });
    };
    const timer = setTimeout(() => finish({ ok: false, error: `Délai dépassé (${Math.round(timeout / 1000)} s) : commande arrêtée` }), timeout);
    const take = d => { if (size >= OUT_MAX) { truncated = true; return; } const b = d.subarray(0, OUT_MAX - size); chunks.push(b); size += b.length; if (b.length < d.length) truncated = true; };
    ssh.on('ready', () => ssh.exec(cmd, (err, stream) => {
      if (err) return finish({ ok: false, error: 'Le serveur refuse de lancer une commande : ' + err.message });
      stream.on('data', take); stream.stderr.on('data', take);
      stream.on('close', (code, signal) => finish({ ok: code === 0, code: code ?? null, ...(signal && { signal }) }));
    }));
    ssh.on('error', e => finish({ ok: false, error: badFp ? 'L’empreinte du serveur a changé : rien n’a été envoyé' : e.message }));
    ssh.on('close', () => finish({ ok: false, error: 'Connexion fermée par le serveur' }));
    connect(ssh, host, secret, fp => { badFp = fp !== host.fp; return !badFp; }).catch(e => finish({ ok: false, error: e.message }));
  });
}
async function runMany(hosts, cmd, timeout) {
  const results = new Array(hosts.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, hosts.length) }, async () => {
    while (i < hosts.length) { const k = i++, h = hosts[k]; results[k] = { id: h.id, name: h.name, ...(await runOn(h, cmd, timeout)) }; }
  }));
  return results;
}

module.exports = { MAX, check, clean, newId, runOn, runMany, hintFor };
