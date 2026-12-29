'use strict';
/* Transparence des fenêtres : 0 % (opaque, comme avant) à 60 %, par pas de 5. Réglage du serveur, comme l'ambiance :
   donné par /api/status, vérifié, gardé au redémarrage et repris par la sauvegarde. */
const test = require('node:test');
const assert = require('node:assert');
const { cometssh } = require('./banc/cometssh');

let app;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });

test('par défaut : 0 % (fenêtres opaques, rien ne change pour une installation existante)', async () => {
  assert.strictEqual((await app.api('/api/status')).data.transparence, 0);
});

test('valeur vérifiée et enregistrée', async () => {
  for (const bad of [-5, 61, 65, 100, 12, 12.5, '20', '', null, true, [20], { v: 20 }])
    assert.strictEqual((await app.api('/api/settings', 'PUT', { transparence: bad })).status, 400, JSON.stringify(bad));
  for (const ok of [5, 35, 60, 0]) {
    const r = await app.api('/api/settings', 'PUT', { transparence: ok });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.data.transparence, ok);
    assert.strictEqual((await app.api('/api/status')).data.transparence, ok);
  }
});

test('gardée au redémarrage, et reprise par la sauvegarde', async () => {
  await app.api('/api/settings', 'PUT', { transparence: 40 });
  await app.restart();
  assert.strictEqual((await app.api('/api/status')).data.transparence, 40);
  const f = (await app.api('/api/backup/export', 'POST', { include: { settings: true }, current: app.password })).data;
  assert.strictEqual(f.settings.transparence, 40);
  await app.api('/api/settings', 'PUT', { transparence: 10 });
  const r = await app.api('/api/backup/restore', 'POST', { file: f, restore: { settings: true }, current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.strictEqual((await app.api('/api/status')).data.transparence, 40);
});
