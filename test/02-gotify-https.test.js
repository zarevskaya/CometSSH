'use strict';
/* Gotify : HTTPS obligatoire (décision de l'utilisateur, 2026-12-13). Le jeton ne doit jamais partir en clair.
   + redirections refusées (une redirection pourrait renvoyer le jeton ailleurs, ou vers http://).
   + non-régression : Gotify en HTTPS fonctionne comme avant. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { cometssh } = require('./banc/cometssh');
const { fauxGotify, certificat } = require('./banc/faux-gotify');

const TOKEN = 'AbCdEf123456';
let app, cert, enClair, chiffre, redirige;

test.before(async () => {
  cert = certificat();
  enClair = await fauxGotify();
  chiffre = await fauxGotify({ tls: cert });
  redirige = await fauxGotify({ tls: cert, redirectTo: `http://127.0.0.1:${enClair.address().port}/message` });
  app = await cometssh({ extraEnv: { NODE_EXTRA_CA_CERTS: cert.cert } });
});
test.after(async () => { await app?.stop(); enClair?.close(); chiffre?.close(); redirige?.close(); fs.rmSync(cert.dir, { recursive: true, force: true }); });

const httpUrl = () => `http://127.0.0.1:${enClair.address().port}`;
const httpsUrl = () => `https://localhost:${chiffre.address().port}`;
const tokensEnClair = () => enClair.requests.filter(r => r.token).length;
// CometSSH n'accepte qu'un essai toutes les 3 secondes (protection voulue) : on attend entre deux essais.
let dernierEssai = 0;
const essai = async body => {
  const attente = dernierEssai + 3200 - Date.now(); if (attente > 0) await new Promise(r => setTimeout(r, attente));
  dernierEssai = Date.now();
  return app.api('/api/notify/test', 'POST', body);
};
const MOT_DE_PASSE = 'mot-de-passe-de-test-42';

test('adresse http:// refusée à l’enregistrement, avec un message clair', async () => {
  const r = await app.api('/api/notify', 'PUT', { url: httpUrl(), token: TOKEN, enabled: true });
  assert.strictEqual(r.status, 400, JSON.stringify(r));
  assert.match(r.data.error, /HTTPS/);
  assert.strictEqual(r.data.field, 'url');
});

test('essai vers une adresse http:// : refusé, et le jeton n’est jamais envoyé', async () => {
  const avant = tokensEnClair();
  const r = await essai({ url: httpUrl(), token: TOKEN });
  assert.strictEqual(r.status, 400, JSON.stringify(r));
  assert.match(r.data.error, /HTTPS/);
  assert.strictEqual(tokensEnClair(), avant, 'le jeton est parti en clair');
});

test('Gotify en HTTPS : essai réussi, jeton bien reçu (non-régression)', async () => {
  const r = await essai({ url: httpsUrl(), token: TOKEN });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  assert.ok(chiffre.requests.some(q => q.path === '/message' && q.token === TOKEN && q.ua === 'CometSSH'));
});

test('Gotify en HTTPS : enregistrement et activation (non-régression)', async () => {
  const r = await app.api('/api/notify', 'PUT', { url: httpsUrl() + '/', token: TOKEN, enabled: true, current: MOT_DE_PASSE });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  const v = await app.api('/api/notify');
  assert.strictEqual(v.data.url, httpsUrl(), 'adresse nettoyée (sans / final)');
  assert.ok(v.data.enabled && v.data.hasToken);
});

test('redirection (même vers http://) : refusée, le jeton ne suit pas', async () => {
  const avant = tokensEnClair();
  const r = await essai({ url: `https://localhost:${redirige.address().port}`, token: TOKEN });
  assert.strictEqual(r.status, 502, JSON.stringify(r));
  assert.match(r.data.error, /redirection/i);
  assert.strictEqual(tokensEnClair(), avant, 'le jeton a suivi la redirection');
});

test('installation déjà réglée en http:// : plus rien n’est envoyé en clair, et l’écran le signale', async () => {
  await app.restart(db => { db.notify.url = httpUrl(); });       // réglage fait avant ce correctif
  const avant = tokensEnClair();
  const r = await essai({});      // essai avec le réglage enregistré (même chemin que les alertes)
  assert.notStrictEqual(r.status, 200, JSON.stringify(r));
  assert.match(r.data.error, /HTTPS/);
  assert.strictEqual(tokensEnClair(), avant, 'le jeton est parti en clair');
  const v = await app.api('/api/notify');
  assert.strictEqual(v.data.insecureUrl, true, 'l’écran doit signaler l’adresse non chiffrée');
  // Corriger l'adresse en https suffit à tout remettre en marche, sans retaper le jeton.
  const fix = await app.api('/api/notify', 'PUT', { url: httpsUrl(), current: MOT_DE_PASSE });
  assert.strictEqual(fix.status, 200, JSON.stringify(fix));
  const ok = await essai({});
  assert.strictEqual(ok.status, 200, JSON.stringify(ok));
});
