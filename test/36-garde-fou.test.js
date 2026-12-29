'use strict';
/* Garde-fou de maintenance : les fichiers de l'interface (public/js/NN-*.js) partagent leurs noms de premier niveau.
   Un nom déclaré deux fois casse l'application ; une variable locale ou un paramètre qui reprend un nom commun le masque
   dans sa fonction (c'est ce qui avait cassé la restauration en 0.8.3 : une variable locale « load »).
   Voir aussi : npm run bilan. */
const test = require('node:test');
const assert = require('node:assert');
const a = require('../scripts/analyse-code');

test('l’analyse elle-même : textes, commentaires et expressions régulières ignorés', () => {
  const code = a.blank("const x = '{'; // }\n/* { */ const r = /[}{]/g, t = `a${b ? '}' : `{${c}`}`;\n");
  assert.strictEqual(code.split('\n').length, 3);
  assert.strictEqual((code.match(/[{}]/g) || []).join(''), '{{}}');   // seules les accolades des ${…} restent
  assert.deepStrictEqual(a.bindingNames('a, { b, c: d, e: { f } }, [g], h = 1, ...i'), ['a', 'b', 'd', 'f', 'g', 'h', 'i']);
});

test('aucun nom commun de l’interface déclaré deux fois', () => {
  const { duplicates } = a.shadowing();
  assert.deepStrictEqual(duplicates, [], duplicates.map(d => `${d.name} : ${d.where.join(', ')}`).join('\n'));
});

test('aucun nom commun de l’interface masqué par une variable locale ou un paramètre', () => {
  const { shadows } = a.shadowing();
  assert.deepStrictEqual(shadows.map(s => `${s.name} (${s.kind}) ${s.file}:${s.line}`), [],
    'Renommez la variable locale (ou le paramètre) pour ne pas cacher le nom commun du même nom.');
});
