'use strict';
/* F6 de l'audit :
   1. « Compresser » et « Télécharger en archive » refusaient « / » (tout le disque), mais pas « // », « /. » ou « /x/.. ».
   2. Sans zip installé, le compresseur Python de secours suivait les liens symboliques : un lien vers un dossier parent le
      faisait tourner en boucle (disque et processeur du serveur). Il les enregistre désormais comme des liens, comme zip -y. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const { cometssh } = require('./banc/cometssh');
const { fauxSsh } = require('./banc/faux-ssh');
const archives = require('../src/archives');

let app, ssh, home, hostId, REFUS;
test.before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-cible-'));
  ssh = await fauxSsh({ home });
  app = await cometssh();
  const h = { name: 'cible', address: '127.0.0.1', port: ssh.address().port, username: 'cible', password: 'secret' };
  const t = await app.api('/api/test', 'POST', h);
  hostId = (await app.api('/api/hosts', 'POST', { ...h, fp: t.data.fp })).data.id;
  // Message de refus de CometSSH (celui que reçoit « / ») : les autres écritures doivent recevoir le même.
  REFUS = (await app.api(`/api/sftp/${hostId}/archive?path=%2F&format=tar.gz&check=1`)).data.error;
});
test.after(async () => { await app?.stop(); ssh?.close(); fs.rmSync(home, { recursive: true, force: true }); });

test('« / » écrit autrement (//, /., /x/..) : refusé comme « / », avant toute action', async () => {
  for (const p of ['/', '//', '/.', '/./', '/tmp/..', '//tmp/../.']) {
    const a = await app.api(`/api/sftp/${hostId}/archive?path=${encodeURIComponent(p)}&format=tar.gz&check=1`);
    assert.strictEqual(a.data?.error, REFUS, `archive de ${p} : ${JSON.stringify(a)}`);
    const c = await app.api(`/api/sftp/${hostId}/compress`, 'POST', { path: p, format: 'tar.gz' });
    assert.strictEqual(c.data?.error, REFUS, `compression de ${p} : ${JSON.stringify(c)}`);
  }
});

test('un dossier ordinaire passe toujours le contrôle (non-régression)', async () => {
  const a = await app.api(`/api/sftp/${hostId}/archive?path=${encodeURIComponent('/home/x/projet')}&format=tar.gz&check=1`);
  assert.notStrictEqual(a.data?.error, REFUS, JSON.stringify(a));
});

// Lance la commande de compression zip comme sur un serveur sans « zip » : seul python3 est dans le PATH.
function compresserSansZip(dir, name) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-bin-'));
  fs.symlinkSync(spawnSync('sh', ['-c', 'command -v python3']).stdout.toString().trim(), path.join(bin, 'python3'));
  const out = path.join(dir, name + '.zip');
  const r = spawnSync('/bin/sh', ['-c', archives.commands.compress(archives.FORMATS.zip, dir, name, out)], { env: { PATH: bin }, timeout: 15000 });
  fs.rmSync(bin, { recursive: true, force: true });
  return { ...r, out };
}
const contenu = zip => spawnSync('python3', ['-c', 'import sys, zipfile\nfor i in zipfile.ZipFile(sys.argv[1]).infolist(): print(i.filename, oct(i.external_attr >> 16))', zip]).stdout.toString();

test('sans zip : un lien vers le dossier parent est enregistré comme un lien, sans boucle', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-cible-'));
  try {
    fs.mkdirSync(path.join(base, 'd')); fs.writeFileSync(path.join(base, 'd', 'note.txt'), 'bonjour');
    fs.symlinkSync('..', path.join(base, 'd', 'boucle'));
    const t = Date.now(), r = compresserSansZip(base, 'd');
    console.log(`  durée : ${Date.now() - t} ms, code ${r.status}, ${r.error ? 'interrompu' : 'terminé'}`);
    assert.strictEqual(r.status, 0, 'compression en échec ou interrompue : ' + (r.stderr || '').toString().slice(-300));
    const list = contenu(r.out);
    assert.match(list, /^d\/note\.txt /m);
    assert.match(list, /^d\/boucle 0o120/m, 'le lien doit être gardé comme lien :\n' + list);
    assert.ok(fs.statSync(r.out).size < 100000, 'archive anormalement grosse');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('sans zip : dossier ordinaire compressé comme avant (non-régression)', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-cible-'));
  try {
    fs.mkdirSync(path.join(base, 'd', 'sous'), { recursive: true });
    fs.writeFileSync(path.join(base, 'd', 'a.txt'), 'a'); fs.writeFileSync(path.join(base, 'd', 'sous', 'b.txt'), 'b');
    const r = compresserSansZip(base, 'd');
    assert.strictEqual(r.status, 0);
    const list = contenu(r.out);
    for (const f of ['d/a.txt', 'd/sous/b.txt']) assert.match(list, new RegExp('^' + f + ' ', 'm'));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
