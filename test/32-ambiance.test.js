'use strict';
/* Ambiance (fond de l'application) : graphite par défaut, nuit, moka, noir. Réglage du serveur, comme la couleur d'accent :
   donné dès la page de connexion (/api/status), vérifié, et repris par la sauvegarde. */
const test = require('node:test');
const assert = require('node:assert');
const { cometssh } = require('./banc/cometssh');

let app;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });

test('par défaut : graphite (rien ne change pour une installation existante)', async () => {
  assert.strictEqual((await app.api('/api/status')).data.ambiance, 'graphite');
});

test('choix vérifié et enregistré', async () => {
  for (const bad of ['blanc', '', 3, null, '__proto__'])
    assert.strictEqual((await app.api('/api/settings', 'PUT', { ambiance: bad })).status, 400, JSON.stringify(bad));
  for (const ok of ['nuit', 'moka', 'noir', 'catppuccin', 'gruvbox', 'nord', 'tokyo', 'dracula', 'rose-pine', 'forest', 'graphite']) {
    const r = await app.api('/api/settings', 'PUT', { ambiance: ok });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.data.ambiance, ok);
    assert.strictEqual((await app.api('/api/status')).data.ambiance, ok);
  }
  const rAuto = await app.api('/api/settings', 'PUT', { theme: 'auto' });
  assert.strictEqual(rAuto.status, 200); assert.strictEqual(rAuto.data.theme, 'auto');
});

test('gardé au redémarrage, et repris par la sauvegarde', async () => {
  await app.api('/api/settings', 'PUT', { ambiance: 'moka' });
  await app.restart();
  assert.strictEqual((await app.api('/api/status')).data.ambiance, 'moka');
  const f = (await app.api('/api/backup/export', 'POST', { include: { settings: true }, current: app.password })).data;
  assert.strictEqual(f.settings.ambiance, 'moka');
  await app.api('/api/settings', 'PUT', { ambiance: 'nuit' });
  const r = await app.api('/api/backup/restore', 'POST', { file: f, restore: { settings: true }, current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.strictEqual((await app.api('/api/status')).data.ambiance, 'moka');
});
