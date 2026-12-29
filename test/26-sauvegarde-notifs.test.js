'use strict';
/* Réglages des notifications (Gotify, e-mail, évènements) dans la sauvegarde. Jeton Gotify et mot de passe e-mail :
   seulement si le fichier est protégé par la phrase de passe, et chiffrés avec elle. Restauration : tout vérifié avant de
   modifier quoi que ce soit, comme dans Paramètres › Notifications. */
const test = require('node:test');
const assert = require('node:assert');
const { cometssh } = require('./banc/cometssh');

const JETON = 'AbCdEfGhIjKlMnO', MDP_MAIL = 'mdp-envoi-tres-secret', PHRASE = 'tamori-vekula-sopine-47';
const REGLAGES = {
  url: 'https://gotify.exemple.fr', token: JETON, enabled: true, events: { down: true, security: true, disk: false },
  email: { enabled: true, host: 'smtp.exemple.fr', port: 587, security: 'starttls', user: 'moi@exemple.fr', password: MDP_MAIL,
    from: 'moi@exemple.fr', to: ['alertes@exemple.fr', 'moi@exemple.fr'] },
};
let app, avecPhrase, sansPhrase;
const notifs = async () => { const { status: _, ...v } = (await app.api('/api/notify')).data; delete v.status; return v; };
const restaurer = (file, extra = {}) => app.api('/api/backup/restore', 'POST', { file, restore: { notify: true }, current: app.password, ...extra });

test.before(async () => {
  app = await cometssh();
  const r = await app.api('/api/notify', 'PUT', { ...REGLAGES, current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
});
test.after(async () => { await app?.stop(); });

test('export avec phrase de passe : réglages des notifications inclus, jeton et mot de passe chiffrés', async () => {
  const r = await app.api('/api/backup/export', 'POST', { include: { notify: true }, encryptAll: true, passphrase: PHRASE, current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  const texte = JSON.stringify(r.data);
  assert.ok(!texte.includes(JETON) && !texte.includes(MDP_MAIL) && !texte.includes('gotify.exemple.fr'), 'contenu lisible dans un fichier entièrement chiffré');
  const ouvert = await app.api('/api/backup/open', 'POST', { file: r.data, passphrase: PHRASE });
  assert.strictEqual(ouvert.status, 200);
  assert.strictEqual(ouvert.data.notify?.gotify?.url, 'https://gotify.exemple.fr');
  assert.ok(ouvert.data.notifySecrets, 'jeton et mot de passe absents');
  assert.ok(!JSON.stringify(ouvert.data).includes(JETON) && !JSON.stringify(ouvert.data).includes(MDP_MAIL), 'jeton ou mot de passe en clair une fois le fichier ouvert');
  avecPhrase = ouvert.data;
});

test('export sans phrase de passe : réglages inclus, mais ni jeton ni mot de passe', async () => {
  const r = await app.api('/api/backup/export', 'POST', { include: { notify: true }, current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.deepStrictEqual(r.data.notify?.email?.to, ['alertes@exemple.fr', 'moi@exemple.fr']);
  assert.ok(!r.data.notifySecrets);
  const texte = JSON.stringify(r.data);
  assert.ok(!texte.includes(JETON) && !texte.includes(MDP_MAIL), 'jeton ou mot de passe dans un fichier sans phrase de passe');
  sansPhrase = r.data;
});

test('restauration sur une autre installation (autre MASTER_KEY) : tout revient, jeton et mot de passe compris', async () => {
  const avant = await notifs();
  await app.stop(); app = await cometssh();                        // installation neuve, autre clé
  assert.strictEqual((await notifs()).enabled, false);
  const r = await restaurer(avecPhrase, { passphrase: PHRASE });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.strictEqual(r.data.notify, true);
  assert.deepStrictEqual(await notifs(), avant);
});

test('fichier sans jeton ni mot de passe, même adresses qu’ici : ceux d’ici sont gardés', async () => {
  const avant = await notifs();
  const r = await restaurer(sansPhrase);
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.deepStrictEqual(await notifs(), avant);
  assert.ok(!r.data.notifyMissing?.length, JSON.stringify(r.data));
});

test('fichier sans jeton ni mot de passe, sur une installation vierge : réglages repris, jeton et mot de passe à ressaisir', async () => {
  await app.stop(); app = await cometssh();
  const r = await restaurer(sansPhrase);
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.deepStrictEqual(r.data.notifyMissing, ['token', 'password']);
  const n = await notifs();
  assert.strictEqual(n.url, 'https://gotify.exemple.fr');
  assert.strictEqual(n.hasToken, false);
  assert.strictEqual(n.email.host, 'smtp.exemple.fr');
  assert.strictEqual(n.email.hasPassword, false);
  assert.deepStrictEqual(n.events, { down: true, security: true, disk: false, backup: true, updates: true });   // backup, updates : évènements ajoutés après ce fichier, actifs par défaut
});

test('fichier piégé (Gotify en http://, destinataire invalide, e-mail sans chiffrement, évènements faux) : refusé, rien n’est modifié', async () => {
  const avant = await notifs();
  const piege = f => ({ ...sansPhrase, hosts: [{ id: '0d9c3a8e-2f7b-4c1d-9e6a-5b4c3d2e1f00', name: 'X', address: '127.0.0.1', port: 22, username: 'u' }], notify: f(structuredClone(sansPhrase.notify)) });
  for (const f of [n => (n.gotify.url = 'http://gotify.exemple.fr', n), n => (n.email.to = ['pas une adresse'], n), n => (n.email.security = 'none', n),
    n => (n.events = { down: 'oui' }, n), n => 'du texte']) {
    const r = await app.api('/api/backup/restore', 'POST', { file: piege(f), restore: { notify: true, hosts: true }, current: app.password });
    assert.strictEqual(r.status, 400, JSON.stringify(r.data));
  }
  assert.deepStrictEqual(await notifs(), avant, 'notifications modifiées');
  assert.strictEqual((await app.api('/api/hosts')).data.length, 0, 'serveur ajouté malgré le refus');
});

test('restauration sans le mot de passe de CometSSH : refusée (non-régression)', async () => {
  const r = await app.api('/api/backup/restore', 'POST', { file: sansPhrase, restore: { notify: true }, current: 'mauvais' });
  assert.notStrictEqual(r.status, 200);
});

test('ancienne sauvegarde sans notifications : restaurée comme avant (non-régression)', async () => {
  const avant = await notifs();
  const ancien = { format: 'cometssh-sauvegarde', version: 1, createdAt: new Date().toISOString(), settings: { theme: 'violet' } };
  const r = await app.api('/api/backup/restore', 'POST', { file: ancien, restore: { settings: true, notify: true }, current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.deepStrictEqual(await notifs(), avant);
});
