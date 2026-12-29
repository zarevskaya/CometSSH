'use strict';
/* Fond d'écran : une image (JPEG, PNG ou WebP, 5 Mo au plus) envoyée depuis Paramètres › Apparence, gardée dans data/,
   servie seulement à une session ouverte. Le serveur reconnaît l'image à ses premiers octets (jamais au nom ni au type
   annoncé) : un SVG, une page HTML ou n'importe quoi d'autre est refusé. Assombrissement (0 à 80 %) et flou (0 à 20 px)
   sont des réglages ordinaires. Le tout part dans la sauvegarde avec les réglages. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const { cometssh } = require('./banc/cometssh');

let app;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });

const png = (n = 600) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(n, 7)]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 1)]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 1, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(300, 2)]);
const envoyer = buf => app.api('/api/wallpaper', 'PUT', { data: buf.toString('base64') });
const lire = (cookie = app.cookie()) => fetch(app.base + '/api/wallpaper', { headers: { Cookie: cookie } });
const fichier = () => path.join(app.dir, 'data', 'fond-ecran');

test('aucun fond d’écran au départ', async () => {
  assert.strictEqual((await app.api('/api/me')).data.fond, null);
  assert.strictEqual((await lire()).status, 404);
  const st = (await app.api('/api/status')).data;
  assert.strictEqual(st.fondSombre, 30); assert.strictEqual(st.fondFlou, 0);
});

test('PNG, JPEG et WebP acceptés, reconnus à leurs premiers octets, et relus à l’identique', async () => {
  for (const [buf, type] of [[png(), 'image/png'], [jpeg, 'image/jpeg'], [webp, 'image/webp']]) {
    const r = await envoyer(buf);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.fond.type, type); assert.match(r.data.fond.v, /^[0-9a-f]{16}$/);
    assert.deepStrictEqual((await app.api('/api/me')).data.fond, r.data.fond);
    const g = await lire();
    assert.strictEqual(g.status, 200); assert.strictEqual(g.headers.get('content-type'), type);
    assert.strictEqual(g.headers.get('x-content-type-options'), 'nosniff');
    assert.match(g.headers.get('cache-control'), /private/);
    assert.ok(Buffer.from(await g.arrayBuffer()).equals(buf));
  }
});

test('refusé : SVG, HTML, texte, vide, faux base64, trop gros (rien n’est remplacé)', async () => {
  await envoyer(png(100)); const avant = fs.readFileSync(fichier());
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  for (const bad of [svg, Buffer.from('<!DOCTYPE html><p>x'), Buffer.from('bonjour'), Buffer.alloc(0), Buffer.from('GIF89a' + 'x'.repeat(50)),
    Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('AVI LIST')]), png(5 * 1024 * 1024 + 1)]) {
    const r = await envoyer(bad);
    assert.ok([400, 413].includes(r.status), `${bad.slice(0, 12)} → ${r.status}`);
  }
  for (const body of [{}, { data: 12 }, { data: '%%%pas-du-base64%%%' }, { data: ['a'] }])
    assert.strictEqual((await app.api('/api/wallpaper', 'PUT', body)).status, 400, JSON.stringify(body));
  assert.ok(fs.readFileSync(fichier()).equals(avant));
  // Juste à la limite : accepté
  assert.strictEqual((await envoyer(png(5 * 1024 * 1024 - 8))).status, 200);
});

test('réservé à une session ouverte', async () => {
  assert.strictEqual((await lire('')).status, 401);
  const r = await fetch(app.base + '/api/wallpaper', { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: app.base }, body: JSON.stringify({ data: png().toString('base64') }) });
  assert.strictEqual(r.status, 401);
  assert.strictEqual((await fetch(app.base + '/api/wallpaper', { method: 'DELETE', headers: { Origin: app.base } })).status, 401);
});

test('retirer le fond d’écran : fichier effacé', async () => {
  await envoyer(png());
  assert.strictEqual((await app.api('/api/wallpaper', 'DELETE')).status, 200);
  assert.strictEqual((await app.api('/api/me')).data.fond, null);
  assert.strictEqual((await lire()).status, 404);
  assert.ok(!fs.existsSync(fichier()));
  assert.strictEqual((await app.api('/api/wallpaper', 'DELETE')).status, 200);   // déjà retiré : sans erreur
});

test('assombrissement et flou vérifiés et enregistrés', async () => {
  for (const [k, bad] of [['fondSombre', [-5, 85, 12, '30', null, 2.5]], ['fondFlou', [-1, 25, 1.5, '4', null, true]]])
    for (const v of bad) assert.strictEqual((await app.api('/api/settings', 'PUT', { [k]: v })).status, 400, `${k}=${JSON.stringify(v)}`);
  const r = await app.api('/api/settings', 'PUT', { fondSombre: 55, fondFlou: 8 });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.data.fondSombre, 55); assert.strictEqual(r.data.fondFlou, 8);
  const st = (await app.api('/api/status')).data;
  assert.strictEqual(st.fondSombre, 55); assert.strictEqual(st.fondFlou, 8);
  // L'image ne se règle pas par /api/settings
  assert.strictEqual((await app.api('/api/settings', 'PUT', { fondEcran: { type: 'image/png', data: png().toString('base64') } })).status, 200);
  assert.strictEqual((await app.api('/api/me')).data.fond, null);
});

test('gardé au redémarrage, repris par la sauvegarde, noté au journal', async () => {
  const img = png(2000);
  await envoyer(img);
  await app.restart();
  assert.ok(Buffer.from(await (await lire()).arrayBuffer()).equals(img));
  const f = (await app.api('/api/backup/export', 'POST', { include: { settings: true }, current: app.password })).data;
  assert.deepStrictEqual(f.settings.fondEcran, { type: 'image/png', data: img.toString('base64') });
  assert.strictEqual(f.settings.fondSombre, 55);
  await app.api('/api/wallpaper', 'DELETE'); await app.api('/api/settings', 'PUT', { fondSombre: 10 });
  const r = await app.api('/api/backup/restore', 'POST', { file: f, restore: { settings: true }, current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.ok(Buffer.from(await (await lire()).arrayBuffer()).equals(img));
  assert.strictEqual((await app.api('/api/me')).data.fond.type, 'image/png');
  assert.strictEqual((await app.api('/api/status')).data.fondSombre, 55);
  // Une image piégée dans un fichier de sauvegarde est ignorée, le reste est restauré
  await app.api('/api/wallpaper', 'DELETE');
  const piege = { ...f, settings: { ...f.settings, fondEcran: { type: 'image/png', data: Buffer.from('<svg onload=alert(1)>').toString('base64') }, fondSombre: 20 } };
  const r2 = await app.api('/api/backup/restore', 'POST', { file: piege, restore: { settings: true }, current: app.password });
  assert.strictEqual(r2.status, 200, JSON.stringify(r2.data));
  assert.strictEqual((await lire()).status, 404);
  assert.strictEqual((await app.api('/api/status')).data.fondSombre, 20);
  const log = (await app.api('/api/log')).data.map(e => e.action).join(' | ');
  assert.match(log, /fond d’écran changé/); assert.match(log, /fond d’écran retiré/);
});

test('une sauvegarde avec un fond d’écran de 5 Mo se restaure', async () => {
  const big = png(5 * 1024 * 1024 - 8);
  assert.strictEqual((await envoyer(big)).status, 200);
  const f = (await app.api('/api/backup/export', 'POST', { include: { settings: true }, current: app.password })).data;
  await app.api('/api/wallpaper', 'DELETE');
  const r = await app.api('/api/backup/restore', 'POST', { file: f, restore: { settings: true }, current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.ok(Buffer.from(await (await lire()).arrayBuffer()).equals(big));
});
