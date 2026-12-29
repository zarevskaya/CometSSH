'use strict';
/* F8 de l'audit (TRUST_PROXY) : une adresse de proxy saisie avec un saut de ligne donnait un .env cassé (ligne orpheline),
   et un « \r\n » faisait échouer la préparation du fichier. Désormais remise sur une seule ligne, comme SSH_ALLOW. */
const test = require('node:test');
const assert = require('node:assert');
const { buildEnv, checkProxy } = require('../src/envcheck');
const base = { access: 'domain', domain: 'ssh.exemple.fr', proxy: 'other' };

for (const [nom, saisie] of [['saut de ligne', '192.168.1.2\n10.0.0.1'], ['saut de ligne Windows', '192.168.1.2\r\n10.0.0.0/8'], ['tabulation', '192.168.1.2\t10.0.0.1']]) {
  test(`adresse du proxy avec ${nom} : une seule ligne TRUST_PROXY, aucune ligne orpheline`, () => {
    let r; assert.doesNotThrow(() => { r = buildEnv({ ...base, proxyIp: saisie }); });
    assert.ok(!r.errors, JSON.stringify(r.errors));
    const lignes = r.text.split('\n');
    assert.deepStrictEqual(lignes.filter(l => /TRUST_PROXY=/.test(l)).length, 1);
    assert.ok(!lignes.some(l => /^10\.0\.0/.test(l)), 'ligne orpheline');
    assert.strictEqual(checkProxy(r.vars.TRUST_PROXY).error, undefined, 'la valeur écrite est relue sans erreur au démarrage');
  });
}

test('adresse du proxy normale : inchangée (non-régression)', () => {
  assert.strictEqual(buildEnv({ ...base, proxyIp: '192.168.1.2' }).vars.TRUST_PROXY, '192.168.1.2');
  assert.strictEqual(buildEnv({ ...base, proxyIp: '192.168.1.2, 10.0.0.0/8' }).vars.TRUST_PROXY, '192.168.1.2, 10.0.0.0/8');
});

test('adresse du proxy invalide : toujours refusée (non-régression)', () => {
  assert.ok(buildEnv({ ...base, proxyIp: '192.168.1.2\nFIN_ENV_COMETSSH\nrm -rf ~' }).errors?.proxyIp);
});
