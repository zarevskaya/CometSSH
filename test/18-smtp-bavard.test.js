'use strict';
/* F7 de l'audit (suite) : l'essai d'e-mail renvoyait le texte du serveur distant, dès son message d'accueil. En visant un autre
   service (FTP, base de données…) on pouvait lire sa bannière (logiciel, version) : un moyen de sonder le réseau.
   Désormais le texte du serveur n'est montré qu'une fois qu'il s'est présenté comme un vrai serveur d'e-mails (SMTP). */
const test = require('node:test');
const assert = require('node:assert');
const net = require('net');
const { cometssh } = require('./banc/cometssh');

let app;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });

// Petit serveur TCP qui répond ligne par ligne selon un scénario.
async function serveur(repondre) {
  const s = net.createServer(c => { c.on('error', () => {}); repondre(c); });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  return s;
}
let dernier = 0;
async function essai(port) {
  const attente = 3100 - (Date.now() - dernier); if (attente > 0) await new Promise(r => setTimeout(r, attente));
  dernier = Date.now();
  return app.api('/api/notify/test', 'POST', { channel: 'email', email: { host: '127.0.0.1', port, security: 'none', from: 'moi@exemple.fr', to: ['moi@exemple.fr'] } });
}

test('service qui n’est pas un serveur d’e-mails (bannière FTP) : sa bannière n’est pas renvoyée', async () => {
  const s = await serveur(c => { c.write('220 ProFTPD-SECRET 1.3.5 Server\r\n'); c.on('data', () => c.write('500 SECRET-FTP commande inconnue\r\n')); });
  const r = await essai(s.address().port); s.close();
  assert.strictEqual(r.status, 502, JSON.stringify(r));
  assert.ok(!/SECRET/.test(r.data.error), 'texte du service renvoyé : ' + r.data.error);
  assert.match(r.data.error, /SMTP/);
});

test('service qui répond n’importe quoi dès l’accueil : rien de son texte n’est renvoyé', async () => {
  const s = await serveur(c => c.write('554 SECRET-BANNIERE interne\r\n'));
  const r = await essai(s.address().port); s.close();
  assert.ok(!/SECRET/.test(r.data.error), 'texte du service renvoyé : ' + r.data.error);
});

test('vrai serveur d’e-mails qui refuse l’expéditeur : son explication reste affichée (non-régression)', async () => {
  const s = await serveur(c => {
    c.write('220 mail.exemple.fr ESMTP\r\n');
    c.on('data', d => { const l = String(d);
      if (/^EHLO/.test(l)) c.write('250-mail.exemple.fr\r\n250 8BITMIME\r\n');
      else if (/^MAIL FROM/.test(l)) c.write('550 5.7.1 Relais refusé pour cet expéditeur\r\n');
      else c.write('221 bye\r\n'); });
  });
  const r = await essai(s.address().port); s.close();
  assert.strictEqual(r.status, 502);
  assert.match(r.data.error, /Relais refusé pour cet expéditeur/);
});

test('vrai serveur d’e-mails qui accepte : essai réussi (non-régression)', async () => {
  const s = await serveur(c => {
    c.write('220 mail.exemple.fr ESMTP\r\n'); let data = false;
    c.on('data', d => { const l = String(d);
      if (data) { if (/\r\n\.\r\n/.test(l)) { data = false; c.write('250 OK reçu\r\n'); } return; }
      if (/^EHLO/.test(l)) c.write('250 mail.exemple.fr\r\n');
      else if (/^DATA/.test(l)) { data = true; c.write('354 go\r\n'); }
      else if (/^QUIT/.test(l)) c.end('221 bye\r\n');
      else c.write('250 OK\r\n'); });
  });
  const r = await essai(s.address().port); s.close();
  assert.strictEqual(r.status, 200, JSON.stringify(r));
});
