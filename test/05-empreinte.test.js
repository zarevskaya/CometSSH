'use strict';
/* Faille #3 de l'audit : après « Oublier l'empreinte » (ou pour un serveur jamais confirmé), CometSSH ne doit JAMAIS envoyer
   les identifiants enregistrés à la machine qui répond, ni tout seul (surveillance) ni sur une action (terminal, fichiers,
   test). Une nouvelle empreinte n'est retenue qu'après avoir été vue puis acceptée par l'utilisateur (mot de passe).
   Scénario : un « attaquant » intercepte l'adresse du serveur sur le réseau (aiguillage) et note les mots de passe reçus. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { fauxSsh } = require('./banc/faux-ssh');
const { aiguillage } = require('./banc/aiguillage');
const { cometssh } = require('./banc/cometssh');
const { fauxGotify, certificat } = require('./banc/faux-gotify');

const pause = ms => new Promise(r => setTimeout(r, ms));
let app, vrai, attaquant, reseau, gotify, cert, home;
const cible = () => ({ name: 'nas', address: '127.0.0.1', port: reseau.address().port, username: 'admin' });

test.before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-cible-'));
  vrai = await fauxSsh({ home }); attaquant = await fauxSsh({ home });
  reseau = await aiguillage(vrai.address().port);
  cert = certificat(); gotify = await fauxGotify({ tls: cert });
  app = await cometssh({ extraEnv: { NODE_EXTRA_CA_CERTS: cert.cert } });
  // Notifications actives : la surveillance automatique tourne (et « Vérifier maintenant » la lance tout de suite).
  const n = await app.api('/api/notify', 'PUT', { url: `https://localhost:${gotify.address().port}`, token: 'jeton-test', enabled: true });
  assert.strictEqual(n.status, 200, JSON.stringify(n));
});
test.after(async () => { await app?.stop(); for (const s of [vrai, attaquant, reseau, gotify]) s?.close(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(cert.dir, { recursive: true, force: true }); });

// Ajoute le serveur comme l'utilisateur : test de connexion (mot de passe tapé), puis enregistrement avec l'empreinte vue.
async function ajouter(extra = {}) {
  const t = await app.api('/api/test', 'POST', { ...cible(), password: 'secret' });
  assert.ok(t.data.ok, JSON.stringify(t));
  const r = await app.api('/api/hosts', 'POST', { ...cible(), password: 'secret', fp: t.data.fp, ...extra });
  assert.strictEqual(r.status, 201, JSON.stringify(r));
  return r.data;
}
const hote = async id => (await app.api('/api/hosts')).data.find(h => h.id === id);
const surveillance = () => app.api('/api/notify/check', 'POST', {});
const fichiers = id => app.api(`/api/sftp/${id}/list?path=${encodeURIComponent(home)}`);
const supprimer = id => app.api('/api/hosts/' + id, 'DELETE', { current: app.password });
async function terminal(id) {
  const t = await app.terminal(id);
  await t.wait(/\$ |empreinte|Empreinte|ALERTE/, 4000); await pause(300); t.close();
  return t.out;
}

test('non-régression : serveur ajouté après un test, terminal, fichiers et surveillance fonctionnent', async () => {
  reseau.vers(vrai.address().port);
  const h = await ajouter();
  assert.ok((await hote(h.id)).fp, 'empreinte enregistrée à l’ajout');
  assert.match(await terminal(h.id), /\$ /, 'terminal ouvert');
  assert.strictEqual((await fichiers(h.id)).status, 200);
  const s = await surveillance();
  assert.strictEqual(s.data.status.hosts.find(x => x.id === h.id)?.state, 'ok', JSON.stringify(s.data.status));
  await supprimer(h.id);
});

test('attaque de l’audit : après « Oublier », la surveillance ne livre pas le mot de passe à l’attaquant', async () => {
  reseau.vers(vrai.address().port);
  const h = await ajouter();
  reseau.vers(attaquant.address().port);                     // l'attaquant intercepte : « empreinte changée »
  await app.api(`/api/hosts/${h.id}/forget-fp`, 'POST', {}); // ancien bouton « Oublier » (n'existe plus après correctif)
  await surveillance();
  await pause(500);
  assert.deepStrictEqual(attaquant.passwords(), [], 'mot de passe livré à l’attaquant par la surveillance');
  await supprimer(h.id);
});

test('serveur sans empreinte confirmée : ni terminal, ni fichiers, ni surveillance, ni test n’envoient le mot de passe', async () => {
  reseau.vers(attaquant.address().port);
  const avant = attaquant.passwords().length;
  // Enregistré sans test (ou ancienne version) : aucune empreinte.
  const r = await app.api('/api/hosts', 'POST', { ...cible(), name: 'jamais-teste', password: 'secret' });
  assert.strictEqual(r.status, 201);
  const id = r.data.id;
  const sortie = await terminal(id);
  assert.match(sortie, /pas encore confirmée/, 'explication dans le terminal :\n' + sortie);
  const f = await fichiers(id);
  assert.notStrictEqual(f.status, 200); assert.match(f.data.error, /pas encore confirmée/);
  const s = await surveillance();
  assert.strictEqual(s.data.status.hosts.find(x => x.id === id)?.state, 'nofp');
  const t = await app.api('/api/test', 'POST', { ...cible(), id });   // test avec les identifiants enregistrés
  assert.ok(!t.data.ok && t.data.unconfirmed && t.data.fp, JSON.stringify(t));
  await pause(500);
  assert.strictEqual(attaquant.passwords().length, avant, 'mot de passe envoyé à une machine non confirmée');
  assert.strictEqual((await hote(id)).fp, undefined, 'aucune empreinte retenue toute seule');
  await supprimer(id);
});

test('« Vérifier l’empreinte » : montre la nouvelle sans rien envoyer ; l’accepter demande le mot de passe', async () => {
  reseau.vers(vrai.address().port);
  const h = await ajouter(); const ancienne = (await hote(h.id)).fp;
  reseau.vers(attaquant.address().port);
  const avant = attaquant.auths.length;
  const p = await app.api(`/api/hosts/${h.id}/probe-fp`, 'POST', {});
  assert.strictEqual(p.status, 200, JSON.stringify(p));
  assert.ok(p.data.fp && p.data.fp !== ancienne && p.data.known === false && p.data.stored === ancienne && p.data.type === 'ssh-ed25519', JSON.stringify(p.data));
  assert.strictEqual(attaquant.auths.length, avant, 'la vérification ne doit même pas tenter de s’authentifier');
  assert.strictEqual((await hote(h.id)).fp, ancienne, 'rien de changé tant que ce n’est pas accepté');
  // Accepter : identité exigée.
  const sans = await app.api(`/api/hosts/${h.id}/accept-fp`, 'POST', { fp: p.data.fp });
  assert.ok(sans.status === 401 || sans.status === 403, JSON.stringify(sans));
  const faux = await app.api(`/api/hosts/${h.id}/accept-fp`, 'POST', { fp: p.data.fp, current: 'mauvais' });
  assert.notStrictEqual(faux.status, 200);
  assert.strictEqual((await hote(h.id)).fp, ancienne, 'acceptée sans le bon mot de passe');
  // Une empreinte jamais vue par CometSSH (inventée) est refusée, même avec le mot de passe.
  const inventee = await app.api(`/api/hosts/${h.id}/accept-fp`, 'POST', { fp: 'SHA256:' + 'A'.repeat(43), current: app.password });
  assert.strictEqual(inventee.status, 400, JSON.stringify(inventee));
  // Retour au vrai serveur (fausse alerte) : on revérifie, on accepte, tout remarche.
  reseau.vers(vrai.address().port);
  const p2 = await app.api(`/api/hosts/${h.id}/probe-fp`, 'POST', {});
  assert.strictEqual(p2.data.known, true, 'même empreinte que celle enregistrée : rien à faire');
  await supprimer(h.id);
});

test('nouvelle clé du vrai serveur (réinstallation) : vérifiée puis acceptée, la connexion repart', async () => {
  // Le « nouveau » serveur est ici l'autre faux serveur : il a une autre clé, et accepte le même mot de passe.
  reseau.vers(vrai.address().port);
  const h = await ajouter();
  reseau.vers(attaquant.address().port);
  const p = await app.api(`/api/hosts/${h.id}/probe-fp`, 'POST', {});
  const ok = await app.api(`/api/hosts/${h.id}/accept-fp`, 'POST', { fp: p.data.fp, current: app.password });
  assert.strictEqual(ok.status, 200, JSON.stringify(ok));
  assert.strictEqual((await hote(h.id)).fp, p.data.fp);
  assert.match(await terminal(h.id), /\$ /, 'terminal ouvert après acceptation');
  await supprimer(h.id);
});

test('empreinte imposée par le navigateur (jamais vue par CometSSH) : ignorée à l’enregistrement', async () => {
  reseau.vers(vrai.address().port);
  const inventee = 'SHA256:' + 'B'.repeat(43);
  const r = await app.api('/api/hosts', 'POST', { ...cible(), name: 'impose', password: 'secret', fp: inventee });
  assert.strictEqual(r.status, 201);
  assert.strictEqual((await hote(r.data.id)).fp, undefined, 'empreinte inventée retenue à la création');
  await supprimer(r.data.id);
  const h = await ajouter(); const vraie = (await hote(h.id)).fp;
  const u = await app.api('/api/hosts/' + h.id, 'PUT', { ...cible(), fp: inventee });
  assert.ok(u.status === 200 || u.status === 400, JSON.stringify(u));
  assert.strictEqual((await hote(h.id)).fp, vraie, 'empreinte remplacée par une modification');
  await supprimer(h.id);
});

test('empreinte changée sans rien faire : terminal et fichiers refusent, aucun mot de passe envoyé (non-régression)', async () => {
  reseau.vers(vrai.address().port);
  const h = await ajouter();
  reseau.vers(attaquant.address().port);
  const avant = attaquant.passwords().length;
  assert.match(await terminal(h.id), /ALERTE/);
  assert.notStrictEqual((await fichiers(h.id)).status, 200);
  await surveillance(); await pause(300);
  assert.strictEqual(attaquant.passwords().length, avant);
  await supprimer(h.id);
});
