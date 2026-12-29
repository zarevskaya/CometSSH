'use strict';
/* Commandes enregistrées : une liste à soi (nom + commande), tapée dans le terminal ouvert, ou lancée sur plusieurs
   serveurs d'un coup (mot de passe et 2FA demandés, résultat de chacun, rien ne part vers un serveur à l'empreinte inconnue). */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { fauxSsh } = require('./banc/faux-ssh');
const { cometssh } = require('./banc/cometssh');

let app, ssh, ssh2, home, h1, h2, hSansFp, cmdId;
test.before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-cible-'));
  ssh = await fauxSsh({ home }); ssh2 = await fauxSsh({ home });
  app = await cometssh();
  const add = async (name, port, withFp = true) => {
    const h = { name, address: '127.0.0.1', port, username: 'cible', password: 'secret' };
    const t = await app.api('/api/test', 'POST', h);
    return (await app.api('/api/hosts', 'POST', { ...h, ...(withFp && { fp: t.data.fp }) })).data.id;
  };
  h1 = await add('un', ssh.address().port);
  h2 = await add('deux', ssh2.address().port);
  hSansFp = await add('inconnu', ssh.address().port, false);
});
test.after(async () => { await app?.stop(); ssh?.close(); ssh2?.close(); fs.rmSync(home, { recursive: true, force: true }); });
const liste = async () => (await app.api('/api/commands')).data;

test('par défaut : aucune commande', async () => {
  assert.deepStrictEqual(await liste(), []);
});

test('ajouter, modifier, supprimer ; champs vérifiés', async () => {
  for (const bad of [{ name: '', cmd: 'ls' }, { name: 'x', cmd: '' }, { name: 'x'.repeat(61), cmd: 'ls' }, { name: 'x', cmd: 'a'.repeat(2001) },
    { name: 'x', cmd: 'ls\u001b[31m' }, { name: 'x', cmd: 'ls\nrm -rf /' }, { name: 'x\u0007', cmd: 'ls' }, { name: 1, cmd: 'ls' }])
    assert.strictEqual((await app.api('/api/commands', 'POST', bad)).status, 400, JSON.stringify(bad));
  const r = await app.api('/api/commands', 'POST', { name: 'Espace disque', cmd: 'df -h /' });
  assert.strictEqual(r.status, 201, JSON.stringify(r.data));
  const c = r.data.find(x => x.name === 'Espace disque'); cmdId = c.id;
  assert.match(cmdId, /^[0-9a-f-]{36}$/);
  const m = await app.api('/api/commands/' + cmdId, 'PUT', { name: 'Qui suis-je', cmd: 'echo "moi=$(id -un)"; echo erreur >&2; exit 3' });
  assert.strictEqual(m.status, 200);
  assert.strictEqual((await liste())[0].name, 'Qui suis-je');
  const tmp = (await app.api('/api/commands', 'POST', { name: 'À jeter', cmd: 'true' })).data.find(x => x.name === 'À jeter');
  assert.strictEqual((await app.api('/api/commands/' + tmp.id, 'DELETE')).status, 200);
  assert.strictEqual((await liste()).length, 1);
  assert.strictEqual((await app.api('/api/commands/__proto__', 'PUT', { name: 'x', cmd: 'y' })).status, 404);
  assert.ok((await app.api('/api/log')).data.some(e => /commande enregistrée/.test(e.action)));
});

test('lancer sur plusieurs serveurs : mot de passe exigé', async () => {
  const r = await app.api(`/api/commands/${cmdId}/run`, 'POST', { hostIds: [h1, h2] });
  assert.strictEqual(r.status, 401);
  assert.strictEqual(ssh.execs.filter(e => /moi=/.test(e)).length, 0, 'rien lancé sans mot de passe');
});

test('résultat de chaque serveur : sortie, erreurs, code de sortie', async () => {
  const r = await app.api(`/api/commands/${cmdId}/run`, 'POST', { hostIds: [h1, h2], current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.strictEqual(r.data.results.length, 2);
  for (const x of r.data.results) {
    assert.strictEqual(x.code, 3, JSON.stringify(x));
    assert.match(x.output, /moi=\S+/); assert.match(x.output, /erreur/);
  }
  assert.deepStrictEqual(r.data.results.map(x => x.name).sort(), ['deux', 'un']);
  assert.ok((await app.api('/api/log')).data.some(e => /commande lancée/.test(e.action) && /Qui suis-je/.test(e.host)));
});

test('serveur à l’empreinte jamais confirmée : refusé sans rien lui envoyer', async () => {
  const avant = ssh.auths.length;
  const r = await app.api(`/api/commands/${cmdId}/run`, 'POST', { hostIds: [hSansFp], current: app.password });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.results[0].ok, false);
  assert.match(r.data.results[0].error, /empreinte/i);
  assert.strictEqual(ssh.auths.length, avant, 'aucune connexion vers lui');
});

test('sudo qui demande un mot de passe : expliqué', async () => {
  const c = (await app.api('/api/commands', 'POST', { name: 'Sudo', cmd: 'echo "sudo: a terminal is required to read the password; either use the -S option" >&2; exit 1' })).data.find(x => x.name === 'Sudo');
  const r = await app.api(`/api/commands/${c.id}/run`, 'POST', { hostIds: [h1], current: app.password });
  assert.match(r.data.results[0].hint, /terminal/);
});

test('sortie énorme : coupée ; commande trop longue : arrêtée au délai', async () => {
  const big = (await app.api('/api/commands', 'POST', { name: 'Bavard', cmd: 'yes CometSSH | head -c 3000000' })).data.find(x => x.name === 'Bavard');
  const r = await app.api(`/api/commands/${big.id}/run`, 'POST', { hostIds: [h1], current: app.password });
  assert.ok(r.data.results[0].output.length <= 70000, String(r.data.results[0].output.length));
  assert.strictEqual(r.data.results[0].truncated, true);
  const lent = (await app.api('/api/commands', 'POST', { name: 'Lent', cmd: 'sleep 30' })).data.find(x => x.name === 'Lent');
  const t = Date.now();
  const r2 = await app.api(`/api/commands/${lent.id}/run`, 'POST', { hostIds: [h1], current: app.password, timeout: 2 });
  assert.ok(Date.now() - t < 10000);
  assert.strictEqual(r2.data.results[0].ok, false); assert.match(r2.data.results[0].error, /délai/i);
});

test('choix invalides : serveur inconnu, aucun serveur, commande inconnue', async () => {
  assert.strictEqual((await app.api(`/api/commands/${cmdId}/run`, 'POST', { hostIds: [], current: app.password })).status, 400);
  assert.strictEqual((await app.api(`/api/commands/${cmdId}/run`, 'POST', { hostIds: ['00000000-0000-4000-8000-000000000000'], current: app.password })).status, 400);
  assert.strictEqual((await app.api('/api/commands/00000000-0000-4000-8000-000000000000/run', 'POST', { hostIds: [h1], current: app.password })).status, 404);
});

test('les commandes partent dans la sauvegarde (réglages) et en reviennent', async () => {
  const f = (await app.api('/api/backup/export', 'POST', { include: { settings: true }, current: app.password })).data;
  assert.ok(f.settings.commands.some(c => c.name === 'Qui suis-je'));
  for (const c of await liste()) await app.api('/api/commands/' + c.id, 'DELETE');
  const r = await app.api('/api/backup/restore', 'POST', { file: f, restore: { settings: true }, current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.ok((await liste()).some(c => c.name === 'Qui suis-je'));
  // Fichier piégé (identifiant spécial, commande sur plusieurs lignes) : ignoré, les commandes en place ne bougent pas.
  for (const commands of [[{ id: '__proto__', name: 'x', cmd: 'ls' }], [{ id: '00000000-0000-4000-8000-000000000001', name: 'x', cmd: 'ls\nrm -rf /' }], 'du texte'])
    await app.api('/api/backup/restore', 'POST', { file: { ...f, settings: { theme: 'jade', commands } }, restore: { settings: true }, current: app.password });
  assert.ok((await liste()).some(c => c.name === 'Qui suis-je'));
  assert.ok(!(await liste()).some(c => c.name === 'x'));
});
