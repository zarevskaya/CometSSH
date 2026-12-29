'use strict';
/* Personnalisation commune à CometSSH, Dockage et Cloud : teinte des panneaux, fonds prédéfinis (application et connexion),
   couleur des icônes, effet des barres de progression, flou jusqu'à 24 px. Réglages du serveur : donnés par /api/status,
   vérifiés, gardés au redémarrage et repris par la sauvegarde. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { cometssh } = require('./banc/cometssh');

let app;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });

const CATALOGUE = {
  surface: ['default', 'accent', 'navy', 'indigo', 'emerald', 'amber', 'rose', 'carbon'],
  bgPreset: ['none', 'aurora', 'mesh', 'sunset', 'ocean', 'forest', 'cosmos', 'grid', 'dots'],
  loginBgPreset: ['meme', 'none', 'aurora', 'mesh', 'sunset', 'ocean', 'forest', 'cosmos', 'grid', 'dots'],
  itemColor: ['accent', 'amber', 'sky', 'violet', 'emerald', 'cyan', 'rose', 'slate'],
  progress: ['aucun', 'shimmer', 'pulse', 'rayures', 'flux', 'neon'],
};

test('valeurs par défaut : rien ne change pour une installation existante', async () => {
  const st = (await app.api('/api/status')).data;
  assert.strictEqual(st.surface, 'default'); assert.strictEqual(st.bgPreset, 'none'); assert.strictEqual(st.loginBgPreset, 'meme');
  assert.strictEqual(st.itemColor, 'accent'); assert.strictEqual(st.progress, 'shimmer');
});

test('chaque choix du catalogue est accepté, tout autre est refusé', async () => {
  for (const [k, ok] of Object.entries(CATALOGUE)) {
    for (const v of ok) {
      const r = await app.api('/api/settings', 'PUT', { [k]: v });
      assert.strictEqual(r.status, 200, `${k}=${v}`); assert.strictEqual(r.data[k], v);
    }
    for (const bad of ['inconnu', '', null, 1, true, ['aurora'], { v: 1 }, 'AURORA'])
      assert.strictEqual((await app.api('/api/settings', 'PUT', { [k]: bad })).status, 400, `${k}=${JSON.stringify(bad)}`);
  }
  assert.strictEqual((await app.api('/api/settings', 'PUT', { bgPreset: 'meme' })).status, 400);   // « meme » : réservé à la connexion
});

test('flou du fond d’écran : 0 à 24 px', async () => {
  for (const k of ['fondFlou', 'loginFondFlou']) {
    for (const bad of [-1, 25, 1.5, '4', null, true]) assert.strictEqual((await app.api('/api/settings', 'PUT', { [k]: bad })).status, 400, `${k}=${bad}`);
    for (const ok of [0, 20, 24]) assert.strictEqual((await app.api('/api/settings', 'PUT', { [k]: ok })).data[k], ok);
  }
});

test('gardés au redémarrage et repris par la sauvegarde', async () => {
  await app.api('/api/settings', 'PUT', { surface: 'navy', bgPreset: 'cosmos', loginBgPreset: 'dots', itemColor: 'violet', progress: 'neon' });
  await app.restart();
  const st = (await app.api('/api/status')).data;
  assert.deepStrictEqual([st.surface, st.bgPreset, st.loginBgPreset, st.itemColor, st.progress], ['navy', 'cosmos', 'dots', 'violet', 'neon']);
  const f = (await app.api('/api/backup/export', 'POST', { include: { settings: true }, current: app.password })).data;
  assert.strictEqual(f.settings.surface, 'navy'); assert.strictEqual(f.settings.progress, 'neon');
});

test('l’interface propose le même catalogue que le serveur (fichiers de l’interface)', () => {
  const dir = path.join(__dirname, '..', 'public');
  const js = fs.readFileSync(path.join(dir, 'js', '03-theme.js'), 'utf8'), css = fs.readFileSync(path.join(dir, 'style.css'), 'utf8');
  const ids = name => { const from = js.indexOf(`const ${name} = [`), to = js.indexOf('\nconst ', from + 1);
    return [...js.slice(from, to).matchAll(/\[\s*'(\w+)'/g)].map(m => m[1]); };
  assert.deepStrictEqual(ids('UI_SURFACES'), CATALOGUE.surface);
  assert.deepStrictEqual(ids('UI_BG_PRESETS'), CATALOGUE.bgPreset);
  assert.deepStrictEqual(ids('UI_ITEM_COLORS'), CATALOGUE.itemColor);
  assert.deepStrictEqual(ids('UI_PROGRESS'), CATALOGUE.progress);
  for (const s of CATALOGUE.surface.slice(1)) for (const m of ['dark', 'light']) assert.ok(css.includes(`html[data-mode=${m}][data-surface=${s}]`), `teinte ${s} (${m})`);
  for (const p of CATALOGUE.progress.slice(1)) assert.ok(css.includes(`data-progress=${p}`), `effet ${p}`);
});
