'use strict';
/* La MASTER_KEY (et l'APP_PASSWORD de l'ancien mode) ne doivent jamais sortir du serveur (audit, 2026-12-13).
   L'assistant .env donne à la place une commande à coller sur la machine, qui reprend la clé dans l'ancien .env.
   On exécute cette commande pour de vrai (bash et sh) dans des dossiers jetables. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { cometssh } = require('./banc/cometssh');

let app;
test.before(async () => { app = await cometssh(); });
test.after(async () => { await app?.stop(); });

const REPONSES = { access: 'domain', domain: 'ssh.exemple.fr', proxy: 'docker', allow: 'list', allowList: '192.168.1.0/24, *.maison.lan', puid: '1000', pgid: '100' };
const ANCIEN = [
  '# mon ancien fichier', 'MASTER_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  "APP_PASSWORD='mon $mot #de passe'", 'DOMAIN=ancien.exemple.fr', 'PUID=1000', 'PGID=1000', ''].join('\n');

// Exécute la commande comme si on la collait dans un terminal, dans le dossier « dir ».
const lancer = (shell, dir, command) => spawnSync(shell, ['-c', command], { cwd: dir, encoding: 'utf8' });
const dossier = (contenu) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cometssh-envtest-'));
  if (contenu !== null) fs.writeFileSync(path.join(d, '.env'), contenu, { mode: 0o644 });
  return d;
};
const mode = f => (fs.statSync(f).mode & 0o777).toString(8);

test('la clé de chiffrement et le mot de passe ne sortent jamais du serveur, même avec le bon mot de passe', async () => {
  const reponses = [
    await app.api('/api/envfile'),
    await app.api('/api/envfile/preview', 'POST', { answers: REPONSES }),
    await app.api('/api/envfile/full', 'POST', { answers: REPONSES, current: app.password }),
  ];
  const tout = JSON.stringify(reponses);
  assert.ok(!tout.includes(app.masterKey), 'la MASTER_KEY a été renvoyée au navigateur');
  assert.ok(!tout.includes(app.password), 'l’APP_PASSWORD a été renvoyé au navigateur');
});

test('l’ancienne route qui donnait la clé n’existe plus', async () => {
  const r = await app.api('/api/envfile/full', 'POST', { answers: REPONSES, current: app.password });
  assert.strictEqual(r.status, 404, JSON.stringify(r));
});

for (const shell of ['bash', 'sh']) {
  test(`commande collée sur la machine (${shell}) : nouveau .env, clé et mot de passe repris, ancien fichier gardé`, async () => {
    const r = await app.api('/api/envfile/preview', 'POST', { answers: REPONSES });
    assert.strictEqual(r.status, 200, JSON.stringify(r));
    assert.ok(r.data.command, 'commande fournie');
    const d = dossier(ANCIEN);
    try {
      const out = lancer(shell, d, r.data.command);
      assert.strictEqual(out.status, 0, out.stdout + out.stderr);
      assert.match(out.stdout, /clé de chiffrement conservée/);
      const nouveau = fs.readFileSync(path.join(d, '.env'), 'utf8');
      const lignes = nouveau.split('\n');
      assert.deepStrictEqual(lignes.filter(l => l.startsWith('MASTER_KEY')), [ANCIEN.split('\n')[1]], 'clé reprise telle quelle, une seule fois');
      assert.deepStrictEqual(lignes.filter(l => l.startsWith('APP_PASSWORD')), ["APP_PASSWORD='mon $mot #de passe'"], 'mot de passe repris tel quel (ancien mode)');
      assert.ok(lignes.includes('DOMAIN=ssh.exemple.fr') && !nouveau.includes('ancien.exemple.fr'), 'nouveaux réglages appliqués');
      assert.ok(lignes.includes('SSH_ALLOW=192.168.1.0/24, *.maison.lan') && lignes.includes('PGID=100'));
      assert.strictEqual(lignes.indexOf(ANCIEN.split('\n')[1]) > lignes.findIndex(l => /^# Clé de chiffrement/.test(l)), true, 'clé à sa place, sous son commentaire');
      assert.strictEqual(fs.readFileSync(path.join(d, '.env.bak'), 'utf8'), ANCIEN, 'ancien fichier sauvegardé à l’identique');
      assert.strictEqual(mode(path.join(d, '.env')), '600'); assert.strictEqual(mode(path.join(d, '.env.bak')), '600');
      assert.ok(!fs.existsSync(path.join(d, '.env.new')), 'pas de fichier temporaire laissé');
      // Relancée une 2e fois (double collage) : toujours correct.
      assert.strictEqual(lancer(shell, d, r.data.command).status, 0);
      assert.strictEqual(fs.readFileSync(path.join(d, '.env'), 'utf8'), nouveau);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
}

for (const shell of ['bash', 'sh']) {
  test(`commande collée dans un terminal interactif (${shell}), comme sur le NAS`, async () => {
    const { command } = (await app.api('/api/envfile/preview', 'POST', { answers: REPONSES })).data;
    assert.ok(!/[!\t]/.test(command), 'ni « ! » (historique de bash) ni tabulation (complétion) dans la commande');
    const d = dossier(ANCIEN);
    try {
      const argv = shell === 'bash' ? ['bash', '--norc', '--noprofile', '-i'] : ['sh', '-i'];
      const out = spawnSync('python3', ['-I', path.join(__dirname, 'banc', 'shell-reel.py'), ...argv],
        { cwd: d, input: command + '\nexit\n', encoding: 'utf8', timeout: 15000, env: { PATH: process.env.PATH, HOME: d, PS1: '$ ' } });
      assert.match(out.stdout, /clé de chiffrement conservée/, out.stdout);
      const lignes = fs.readFileSync(path.join(d, '.env'), 'utf8').split('\n');
      assert.ok(lignes.includes(ANCIEN.split('\n')[1]) && lignes.includes('DOMAIN=ssh.exemple.fr'));
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
}

test('commande lancée au mauvais endroit (pas de .env, ou .env sans clé) : rien n’est modifié, message clair', async () => {
  const { command } = (await app.api('/api/envfile/preview', 'POST', { answers: REPONSES })).data;
  for (const contenu of [null, 'DOMAIN=x.fr\n']) {
    const d = dossier(contenu);
    try {
      const out = lancer('sh', d, command);
      assert.notStrictEqual(out.status, 0);
      assert.match(out.stdout + out.stderr, /Rien n’a été modifié/);
      assert.deepStrictEqual(fs.readdirSync(d), contenu === null ? [] : ['.env']);
      if (contenu) assert.strictEqual(fs.readFileSync(path.join(d, '.env'), 'utf8'), contenu);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  }
});

test('réponses invalides : refusées, pas de commande (non-régression des contrôles)', async () => {
  const r = await app.api('/api/envfile/preview', 'POST', { answers: { ...REPONSES, domain: 'pas un domaine', } });
  assert.strictEqual(r.status, 400);
  const r2 = await app.api('/api/envfile/preview', 'POST', { answers: { ...REPONSES, proxy: 'other', proxyIp: "192.168.1.2\nFIN_ENV_COMETSSH\nrm -rf ~" } });
  assert.strictEqual(r2.status, 400, JSON.stringify(r2));
});
