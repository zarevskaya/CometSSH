'use strict';
/* M1 de l'audit (1/2) : SSH_ALLOW=*.mondomaine.fr acceptait n'importe quel sous-domaine, même s'il pointe vers une adresse
   interne (127.x, 10.x, 192.168.x…) : un nom suffisait pour viser le réseau local que SSH_ALLOW devait fermer.
   Désormais : un nom autorisé peut pointer vers Internet ; une adresse locale doit en plus être dans SSH_ALLOW. */
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const path = require('path');

// Résout des noms avec un DNS simulé (nom → adresse) et un SSH_ALLOW donné ; renvoie l'adresse choisie ou l'erreur.
function resoudre(allow, dnsTable, noms) {
  const code = `
    require('dns').promises.lookup = async n => { const t = ${JSON.stringify(dnsTable)}; if (!t[n]) throw new Error('introuvable'); return [{ address: t[n], family: t[n].includes(':') ? 6 : 4 }]; };
    const { resolveTarget } = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'net'))});
    Promise.all(${JSON.stringify(noms)}.map(n => resolveTarget(n).then(ip => ip, e => 'refusé'))).then(r => console.log(JSON.stringify(r)));`;
  const out = execFileSync(process.execPath, ['-e', code], { env: { PATH: process.env.PATH, MASTER_KEY: require('crypto').randomBytes(32).toString('hex'), SSH_ALLOW: allow } });
  return Object.fromEntries(noms.map((n, i) => [n, JSON.parse(out)[i]]));
}
const DNS = { 'vps.mondomaine.fr': '203.0.113.10', 'piege.mondomaine.fr': '192.168.1.1', 'boucle.mondomaine.fr': '127.0.0.1', 'nas.mondomaine.fr': '192.168.1.20', 'v6.mondomaine.fr': 'fd00::5', 'ailleurs.fr': '203.0.113.99' };

test('un sous-domaine autorisé qui pointe vers une adresse interne est refusé', () => {
  const r = resoudre('*.mondomaine.fr', DNS, ['piege.mondomaine.fr', 'boucle.mondomaine.fr', 'v6.mondomaine.fr']);
  assert.deepStrictEqual(r, { 'piege.mondomaine.fr': 'refusé', 'boucle.mondomaine.fr': 'refusé', 'v6.mondomaine.fr': 'refusé' });
});

test('un nom autorisé qui pointe vers Internet reste accepté (non-régression)', () => {
  assert.deepStrictEqual(resoudre('*.mondomaine.fr, ailleurs.fr', DNS, ['vps.mondomaine.fr', 'ailleurs.fr']), { 'vps.mondomaine.fr': '203.0.113.10', 'ailleurs.fr': '203.0.113.99' });
});

test('un nom qui pointe vers une adresse locale listée dans SSH_ALLOW est accepté (non-régression)', () => {
  assert.deepStrictEqual(resoudre('*.mondomaine.fr, 192.168.1.0/24', DNS, ['nas.mondomaine.fr', 'piege.mondomaine.fr', 'boucle.mondomaine.fr']),
    { 'nas.mondomaine.fr': '192.168.1.20', 'piege.mondomaine.fr': '192.168.1.1', 'boucle.mondomaine.fr': 'refusé' });
});

test('sans SSH_ALLOW : tout reste permis, sauf les adresses réservées (non-régression)', () => {
  assert.deepStrictEqual(resoudre('', { ...DNS, 'meta.fr': '169.254.169.254' }, ['piege.mondomaine.fr', 'vps.mondomaine.fr', '192.168.1.5', 'meta.fr']),
    { 'piege.mondomaine.fr': '192.168.1.1', 'vps.mondomaine.fr': '203.0.113.10', '192.168.1.5': '192.168.1.5', 'meta.fr': 'refusé' });
});

test('adresses IP écrites directement : filtrées par SSH_ALLOW comme avant (non-régression)', () => {
  assert.deepStrictEqual(resoudre('*.mondomaine.fr, 10.0.0.0/8', DNS, ['10.1.2.3', '192.168.1.5', '203.0.113.7']), { '10.1.2.3': '10.1.2.3', '192.168.1.5': 'refusé', '203.0.113.7': 'refusé' });
});
