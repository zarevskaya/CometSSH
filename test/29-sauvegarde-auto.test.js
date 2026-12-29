'use strict';
/* Sauvegarde automatique : coupée par défaut ; l'utilisateur choisit quand, combien de fichiers garder et la phrase de passe.
   Fichiers dans data/sauvegardes, entièrement chiffrés, restaurables ailleurs avec la phrase. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const { cometssh } = require('./banc/cometssh');

const PHRASE = 'tamori-vekula-sopine-47';
const REGLAGE = { enabled: true, every: 'day', at: '03:00', day: 1, hours: 6, keep: 3, tz: 'Europe/Paris', passphrase: PHRASE };
let app;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });
const dossier = () => path.join(app.dir, 'data', 'sauvegardes');
const fichiers = () => fs.existsSync(dossier()) ? fs.readdirSync(dossier()).sort() : [];
const etat = async () => (await app.api('/api/autobackup')).data;
const serveur = n => app.api('/api/hosts', 'POST', { name: 'S' + n, address: '127.0.0.' + (n + 1), port: 22, username: 'u', password: 'mdp-' + n });

test('par défaut : coupée, aucun fichier', async () => {
  const e = await etat();
  assert.strictEqual(e.enabled, false);
  assert.deepStrictEqual(e.files, []);
  assert.deepStrictEqual(fichiers(), []);
});

test('activer demande le mot de passe de CometSSH et une phrase de passe solide', async () => {
  assert.strictEqual((await app.api("/api/autobackup", "PUT", REGLAGE)).status, 401);
  assert.strictEqual((await app.api('/api/autobackup', 'PUT', { ...REGLAGE, current: 'mauvais' })).status !== 200, true);
  assert.strictEqual((await app.api('/api/autobackup', 'PUT', { ...REGLAGE, passphrase: 'court', current: app.password })).status, 400);
  assert.strictEqual((await app.api('/api/autobackup', 'PUT', { ...REGLAGE, at: '27:00', current: app.password })).status, 400);
  assert.strictEqual((await etat()).enabled, false);
});

test('activée : une première sauvegarde tout de suite, entièrement chiffrée, sans la phrase en clair nulle part', async () => {
  await serveur(1);
  const r = await app.api('/api/autobackup', 'PUT', { ...REGLAGE, current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.strictEqual(r.data.enabled, true);
  assert.strictEqual(r.data.every, 'day'); assert.strictEqual(r.data.at, '03:00'); assert.strictEqual(r.data.tz, 'Europe/Paris');
  assert.strictEqual(fichiers().length, 1);
  assert.match(fichiers()[0], /^cometssh-auto-\d{4}-\d{2}-\d{2}-\d{4}\.json$/);
  const texte = fs.readFileSync(path.join(dossier(), fichiers()[0]), 'utf8');
  const f = JSON.parse(texte);
  assert.strictEqual(f.format, 'cometssh-sauvegarde'); assert.ok(f.sealed);
  assert.ok(!texte.includes('mdp-1') && !texte.includes('127.0.0.2'), 'contenu lisible dans le fichier');
  assert.ok(!fs.readFileSync(path.join(app.dir, 'data', 'db.json'), 'utf8').includes(PHRASE), 'phrase de passe en clair dans db.json');
  assert.ok(!JSON.stringify(r.data).includes(PHRASE), 'phrase de passe renvoyée au navigateur');
  assert.ok(r.data.next > Date.now(), 'prochaine sauvegarde annoncée');
});

test('le fichier se télécharge et se restaure ailleurs avec la phrase de passe (identifiants compris)', async () => {
  const nom = fichiers()[0];
  const dl = await app.api('/api/autobackup/file?name=' + encodeURIComponent(nom));
  assert.strictEqual(dl.status, 200);
  await app.stop(); app = await cometssh();                    // autre installation, autre MASTER_KEY
  const ouvert = await app.api('/api/backup/open', 'POST', { file: dl.data, passphrase: PHRASE });
  assert.strictEqual(ouvert.status, 200, JSON.stringify(ouvert.data));
  const r = await app.api('/api/backup/restore', 'POST', { file: ouvert.data, restore: { hosts: true, settings: true }, passphrase: PHRASE, current: app.password });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  const h = (await app.api('/api/hosts')).data;
  assert.strictEqual(h.length, 1); assert.strictEqual(h[0].hasPassword, true);
});

test('« Sauvegarder maintenant » : rien de changé = pas de fichier en double ; un changement = un nouveau fichier', async () => {
  assert.strictEqual((await app.api('/api/autobackup', 'PUT', { ...REGLAGE, current: app.password })).status, 200);
  const n = fichiers().length;
  const r = await app.api('/api/autobackup/run', 'POST', {});
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.strictEqual(r.data.last.skipped, true);
  assert.strictEqual(fichiers().length, n);
  await serveur(2);
  await new Promise(res => setTimeout(res, 1100));             // autre minute ou suffixe : jamais d'écrasement
  const r2 = await app.api('/api/autobackup/run', 'POST', {});
  assert.strictEqual(r2.data.last.ok, true); assert.ok(!r2.data.last.skipped);
  assert.strictEqual(fichiers().length, n + 1);
});

test('nombre de fichiers gardés : les plus anciens partent, et seulement eux', async () => {
  fs.writeFileSync(path.join(dossier(), 'a-moi.txt'), 'mon fichier');   // fichier étranger : jamais touché
  for (let i = 3; i <= 6; i++) { await serveur(i); await app.api('/api/autobackup/run', 'POST', {}); }
  const auto = fichiers().filter(f => f.startsWith('cometssh-auto-'));
  assert.strictEqual(auto.length, 3);
  assert.ok(fichiers().includes('a-moi.txt'));
  assert.strictEqual((await etat()).files.length, 3);
});

test('noms de fichiers piégés au téléchargement : refusés', async () => {
  for (const nom of ['../db.json', '../../.env', 'a-moi.txt', 'cometssh-auto-2026-12-14-0300.json/../../db.json'])
    assert.notStrictEqual((await app.api('/api/autobackup/file?name=' + encodeURIComponent(nom))).status, 200, nom);
});

test('échec (dossier inutilisable) : noté au journal et affiché, sans planter', async () => {
  fs.rmSync(dossier(), { recursive: true, force: true }); fs.writeFileSync(dossier(), 'pas un dossier');
  const r = await app.api('/api/autobackup/run', 'POST', {});
  assert.strictEqual(r.data.last.ok, false);
  assert.ok(r.data.last.error);
  assert.ok((await app.api('/api/log')).data.some(e => /sauvegarde automatique en échec/.test(e.action)));
  fs.rmSync(dossier());
  const r2 = await app.api('/api/autobackup/run', 'POST', {});
  assert.strictEqual(r2.data.last.ok, true, JSON.stringify(r2.data.last));
});

test('couper demande le mot de passe ; les fichiers restent', async () => {
  const n = fichiers().length;
  assert.strictEqual((await app.api("/api/autobackup", "PUT", { enabled: false })).status, 401);
  const r = await app.api('/api/autobackup', 'PUT', { enabled: false, current: app.password });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.enabled, false);
  assert.strictEqual(fichiers().length, n);
  assert.strictEqual(r.data.files.length, n, 'fichiers toujours listés (téléchargeables)');
});
