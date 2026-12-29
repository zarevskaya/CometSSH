'use strict';
/* F1 de l'audit : une sauvegarde piégée pouvait donner à un serveur l'identifiant « __proto__ ». Cet identifiant sert de clé
   dans des tables internes (alertes marquées « Résolu », surveillance) : écrire sous « __proto__ » modifie TOUS les objets du
   programme, et pouvait par exemple masquer les alertes de tous les serveurs. Désormais seuls des identifiants au format
   habituel (UUID) sont repris ; les autres sont remplacés. */
const test = require('node:test');
const assert = require('node:assert');
const { cometssh } = require('./banc/cometssh');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
let app;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });

const fichier = hosts => ({ format: 'cometssh-sauvegarde', version: 1, createdAt: new Date().toISOString(), hosts });
const restaurer = (hosts, mode = 'add') => app.api('/api/backup/restore', 'POST', { file: fichier(hosts), restore: { hosts: true }, mode, current: app.password });

test('sauvegarde piégée (identifiants « __proto__ », « constructor ») : remplacés par des identifiants normaux', async () => {
  const r = await restaurer([
    { id: '__proto__', name: 'piège 1', address: '10.9.9.1', port: 22, username: 'u' },
    { id: 'constructor', name: 'piège 2', address: '10.9.9.2', port: 22, username: 'u' },
  ]);
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  const ids = (await app.api('/api/hosts')).data.map(h => h.id);
  assert.strictEqual(ids.length, 2);
  for (const id of ids) assert.match(id, UUID);
});

test('sauvegarde normale : les identifiants d’origine sont gardés (non-régression)', async () => {
  const id = '3f2b8c1e-7a4d-4e9b-9c2a-1d5e6f7a8b9c';
  const r = await restaurer([{ id, name: 'normal', address: '10.9.9.3', port: 22, username: 'u' }]);
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  assert.ok((await app.api('/api/hosts')).data.some(h => h.id === id && h.name === 'normal'));
});

test('db.json contenant déjà un identifiant piégé (restauration faite avant le correctif) : corrigé au démarrage', async () => {
  await app.restart(db => { db.hosts[0].id = '__proto__'; });
  const ids = (await app.api('/api/hosts')).data.map(h => h.id);
  for (const id of ids) assert.match(id, UUID);
  assert.strictEqual((await app.api('/api/hosts')).data.length, 3);
});
