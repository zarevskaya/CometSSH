'use strict';
/* Faille #1 de l'audit : « Ouvrir un terminal ici » ne doit jamais exécuter un morceau du nom de dossier.
   + non-régression : le terminal s'ouvre toujours dans le bon dossier, y compris avec des noms inhabituels. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { fauxSsh } = require('./banc/faux-ssh');
const { cometssh } = require('./banc/cometssh');

const pause = ms => new Promise(r => setTimeout(r, ms));
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// « pwd » a affiché exactement ce dossier (ligne complète)
const afficheDossier = (t, d) => t.wait(new RegExp(`(^|[\\r\\n\\x07l])${esc(d)}\\r\\n`));
let app, ssh, sshSansExec, sshSansShell, home, hostId, hostSansExec, hostSansShell;

test.before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-cible-'));
  ssh = await fauxSsh({ home });
  sshSansExec = await fauxSsh({ home, refuseExec: true });
  sshSansShell = await fauxSsh({ home, sansShell: true });
  app = await cometssh();
  // Comme l'interface : test de connexion, puis enregistrement avec l'empreinte vue (sans elle, aucune connexion : faille #3).
  const add = async (name, port) => {
    const h = { name, address: '127.0.0.1', port, username: 'cible', password: 'secret' };
    const t = await app.api('/api/test', 'POST', h);
    assert.ok(t.data.fp, 'empreinte vue au test : ' + JSON.stringify(t.data));
    return (await app.api('/api/hosts', 'POST', { ...h, fp: t.data.fp })).data.id;
  };
  hostId = await add('cible', ssh.address().port);
  hostSansExec = await add('routeur', sshSansExec.address().port);
  hostSansShell = await add('sans-shell', sshSansShell.address().port);
  assert.ok(hostId && hostSansExec, 'serveurs de test créés');
});
test.after(async () => { await app?.stop(); ssh?.close(); sshSansExec?.close(); sshSansShell?.close(); fs.rmSync(home, { recursive: true, force: true }); });

test('attaque de l’audit : Ctrl-U dans le nom de dossier n’exécute rien', async () => {
  const temoin = path.join(home, 'temoin-attaque');
  fs.mkdirSync(path.join(home, 'x'));
  const t = await app.terminal(hostId, { cwd: `${home}/x\x15echo PREUVE > ${temoin} ; true #` });
  await pause(2500);
  await await t.type('echo FIN-$((40+2))\r');
  await t.wait(/FIN-42/);
  t.close(); await pause(300);
  assert.ok(!fs.existsSync(temoin), 'la commande cachée dans le nom de dossier a été exécutée');
});

test('autres caractères de contrôle (Ctrl-C, Entrée, Échap) : rien n’est exécuté', async () => {
  for (const [nom, c] of [['ctrlc', '\x03'], ['entree', '\r'], ['saut', '\n'], ['echap', '\x1b'], ['c1', '\x9b']]) {
    const temoin = path.join(home, 'temoin-' + nom);
    const t = await app.terminal(hostId, { cwd: `${home}/x${c}touch ${temoin}${c}` });
    await pause(1500); await t.type('echo FIN-$((40+2))\r'); await t.wait(/FIN-42/); t.close(); await pause(200);
    assert.ok(!fs.existsSync(temoin), `exécuté avec ${JSON.stringify(c)}`);
  }
});

test('nom de dossier piégé : le terminal s’ouvre dans le dossier personnel, avec une explication', async () => {
  const t = await app.terminal(hostId, { cwd: `${home}/x\x15id` });
  assert.ok(await t.wait(/caractères invisibles/), 'explication affichée');
  await t.type('pwd\r');
  assert.ok(await afficheDossier(t, home), 'shell utilisable, dans le dossier personnel :\n' + t.out);
  t.close();
});

test('dossiers aux noms inhabituels mais légitimes : ouverts au bon endroit, sans rien exécuter', async () => {
  for (const nom of ['Mes documents', "l'été 2026", 'prix $(touch pwn1) `touch pwn2`', 'a;touch pwn3;b', 'éàü — 日本', '-commence-par-tiret', 'guillemets "doubles"']) {
    const d = path.join(home, nom); fs.mkdirSync(d, { recursive: true });
    const t = await app.terminal(hostId, { cwd: d });
    await t.type('pwd\r');
    assert.ok(await afficheDossier(t, d), `pas dans « ${nom} » :\n${t.out}`);
    t.close(); await pause(200);
  }
  for (const f of ['pwn1', 'pwn2', 'pwn3']) assert.ok(!fs.readdirSync(home, { recursive: true }).some(x => x.endsWith(f)), `${f} créé`);
});

test('dossier disparu : le terminal s’ouvre quand même (dossier personnel)', async () => {
  const t = await app.terminal(hostId, { cwd: path.join(home, 'nexiste-pas') });
  await t.type('echo VIVANT-$((1+1))\r');
  assert.ok(await t.wait(/VIVANT-2/), 'shell utilisable');
  t.close();
});

test('terminal normal (sans dossier) : inchangé', async () => {
  const t = await app.terminal(hostId);
  await t.type('echo NORMAL-$((2+3))\r');
  assert.ok(await t.wait(/NORMAL-5/));
  t.close();
});

test('serveur qui refuse les commandes directes (routeur…) : terminal normal, avec une explication', async () => {
  const t = await app.terminal(hostSansExec, { cwd: path.join(home, 'Mes documents') });
  assert.ok(await t.wait(/n’ouvre pas directement un dossier/), 'explication affichée');
  await t.type('echo ROUTEUR-$((3+4))\r');
  assert.ok(await t.wait(/ROUTEUR-7/), 'shell utilisable:\n' + t.out);
  t.close();
});

test('lancement direct qui échoue aussitôt : terminal normal, avec une explication', async () => {
  const t = await app.terminal(hostSansShell, { cwd: path.join(home, 'Mes documents') });
  assert.ok(await t.wait(/Impossible d’ouvrir ce dossier directement/), 'explication affichée :\n' + t.out);
  await t.type('echo SECOURS-$((4+4))\r');
  assert.ok(await t.wait(/SECOURS-8/), 'shell utilisable :\n' + t.out);
  t.close();
});

test('reprise après rechargement de la page : toujours possible, dans le même shell et le même dossier', async () => {
  const d = path.join(home, 'Mes documents');
  const t = await app.terminal(hostId, { cwd: d });
  await t.type('export MARQUE=reprise-$((5+5))\r'); await pause(800);
  assert.ok(t.id, 'identifiant de shell reçu');
  t.ws.terminate(); await pause(300);                     // page rechargée : coupure sans fermeture volontaire
  const r = await app.terminal(hostId, { resume: t.id, since: 0 });
  assert.ok(await r.wait(/./) && r.resumed, 'shell repris');
  await r.type('echo $MARQUE; pwd\r');
  assert.ok(await r.wait(/reprise-10\r?\n/) && await afficheDossier(r, d), r.out);
  r.close();
});
