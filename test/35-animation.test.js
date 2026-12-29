'use strict';
/* Animation de fond : ciel étoilé par défaut (celle d'origine), réseau, aurore, lucioles, pluie de caractères ou aucune.
   Réglage du serveur, donné dès la page de connexion (/api/status), vérifié, gardé et repris par la sauvegarde. */
const test = require('node:test');
const assert = require('node:assert');
const { cometssh } = require('./banc/cometssh');

let app;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });

test('par défaut : ciel étoilé (rien ne change pour une installation existante)', async () => {
  assert.strictEqual((await app.api('/api/status')).data.animation, 'ciel');
});

test('choix vérifié et enregistré', async () => {
  for (const bad of ['feu', '', 'Ciel', 3, null, true, ['ciel'], '__proto__', 'constructor'])
    assert.strictEqual((await app.api('/api/settings', 'PUT', { animation: bad })).status, 400, JSON.stringify(bad));
  for (const ok of ['reseau', 'aurore', 'lucioles', 'pluie', 'halo', 'vagues', 'grille', 'prisme', 'neige', 'aucune', 'ciel']) {
    const r = await app.api('/api/settings', 'PUT', { animation: ok });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.data.animation, ok);
    assert.strictEqual((await app.api('/api/status')).data.animation, ok);
  }
});

test('mode clair/auto, densité, identité et personnalisation connexion vérifiés et enregistrés', async () => {
  for (const bad of [{ uiMode: 'sepia' }, { densite: 'xxl' }, { loginAnimation: 'feu' }, { loginTheme: 'magenta' }, { appName: 'a'.repeat(49) }])
    assert.strictEqual((await app.api('/api/settings', 'PUT', bad)).status, 400, JSON.stringify(bad));
  const r = await app.api('/api/settings', 'PUT', { uiMode: 'light', densite: 'compact', loginAnimation: 'neige', loginTheme: 'indigo', appName: 'Mon Bastion', subtitle: 'Infrastructure' });
  assert.strictEqual(r.status, 200);
  const st = (await app.api('/api/status')).data;
  assert.strictEqual(st.uiMode, 'light');
  assert.strictEqual(st.densite, 'compact');
  assert.strictEqual(st.loginAnimation, 'neige');
  assert.strictEqual(st.loginTheme, 'indigo');
  assert.strictEqual(st.appName, 'Mon Bastion');
  assert.strictEqual(st.subtitle, 'Infrastructure');
  assert.ok(['account', 'password'].includes(st.mode), 'st.mode reste le mode de connexion (account/password)');
  // Fond de connexion : upload PNG + lecture publique
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(120, 3)]);
  const up = await app.api('/api/wallpaper/login', 'PUT', { data: png.toString('base64') });
  assert.strictEqual(up.status, 200);
  assert.strictEqual(up.data.fondConnexion.type, 'image/png');
  const pub = await fetch(app.base + '/api/wallpaper/login');
  assert.strictEqual(pub.status, 200);
  assert.strictEqual(pub.headers.get('content-type'), 'image/png');
  assert.strictEqual((await app.api('/api/wallpaper/login', 'DELETE')).status, 200);
});

test('gardé au redémarrage, et repris par la sauvegarde', async () => {
  await app.api('/api/settings', 'PUT', { animation: 'lucioles' });
  await app.restart();
  assert.strictEqual((await app.api('/api/status')).data.animation, 'lucioles');
  const f = (await app.api('/api/backup/export', 'POST', { include: { settings: true }, current: app.password })).data;
  assert.strictEqual(f.settings.animation, 'lucioles');
  await app.api('/api/settings', 'PUT', { animation: 'aucune' });
  const r = await app.api('/api/backup/restore', 'POST', { file: f, restore: { settings: true }, current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.strictEqual((await app.api('/api/status')).data.animation, 'lucioles');
});
