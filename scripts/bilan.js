'use strict';
/* Bilan de santé du code : npm run bilan
   Tailles, fonctions très longues, noms masqués, failles connues, dépendances en retard, tests ;
   comparé au bilan de référence (scripts/bilan-reference.json) pour voir si la dette monte ou baisse.
   npm run bilan -- --enregistrer : le bilan du jour devient la nouvelle référence (après un nettoyage, par exemple).
   Ne modifie jamais le code ; sans accès à Internet, failles et mises à jour sont simplement « non vérifiées ». */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const a = require('./analyse-code');

const REF = path.join(__dirname, 'bilan-reference.json');
const SEUIL_FICHIER = 600, SEUIL_FONCTION = 150;   // lignes : au-delà, signalé

function npm(args) {
  const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', [...args, '--json'], { cwd: a.ROOT, encoding: 'utf8', timeout: 60000 });
  try { return JSON.parse(r.stdout || 'null'); } catch { return null; }
}

function mesurer() {
  const sizes = a.sizes();
  const fns = [...a.serverFiles(), ...a.clientFiles()].flatMap(a.functions).filter(f => f.name !== 'exports');   // exports = table des routes
  const sh = a.shadowing();
  const audit = npm(['audit', '--omit=dev']);
  const outdated = npm(['outdated']);
  const vuln = audit?.metadata?.vulnerabilities;
  return {
    date: new Date().toISOString().slice(0, 10),
    version: require('../package.json').version,
    lignesServeur: sizes.filter(s => /^(src|server)/.test(s.file)).reduce((n, s) => n + s.lines, 0),
    lignesInterface: sizes.filter(s => s.file.startsWith('public/js')).reduce((n, s) => n + s.lines, 0),
    grosFichiers: sizes.filter(s => s.lines > SEUIL_FICHIER).map(s => `${s.file} (${s.lines})`),
    longuesFonctions: fns.filter(f => f.lines > SEUIL_FONCTION).sort((x, y) => y.lines - x.lines).map(f => `${f.name} ${f.file}:${f.line} (${f.lines})`),
    lignesTropLongues: sizes.reduce((n, s) => n + s.longLines, 0),
    nomsCommuns: sh.globals,
    nomsEnDouble: sh.duplicates.map(d => `${d.name} : ${d.where.join(', ')}`),
    nomsMasques: sh.shadows.map(s => `${s.name} (${s.kind}) ${s.file}:${s.line}`),
    aFaire: a.todos().map(t => `${t.file}:${t.line}`),
    tests: a.tests(),
    failles: vuln ? vuln.total ?? Object.values(vuln).reduce((n, v) => n + v, 0) : null,
    enRetard: outdated && typeof outdated === 'object' ? Object.entries(outdated).map(([k, v]) => `${k} ${v.current} → ${v.latest}`) : null,
  };
}

const b = mesurer();
let ref = null;
try { ref = JSON.parse(fs.readFileSync(REF, 'utf8')); } catch { /* pas encore de référence */ }

// Écart avec la référence, en mots : « +40 », « −3 », « = »
const ecart = (now, before, mieux = 'bas') => {
  if (before === undefined || before === null || now === null) return '';
  const d = now - before;
  if (!d) return '  (=)';
  const bon = mieux === 'bas' ? d < 0 : d > 0;
  return `  (${d > 0 ? '+' : '−'}${Math.abs(d)} ${bon ? 'mieux' : 'à surveiller'})`;
};
const n = x => Array.isArray(x) ? x.length : x;
const ligne = (titre, val, avant, mieux, detail) => {
  console.log(`  ${titre.padEnd(42)} ${String(val ?? 'non vérifié').padStart(6)}${ecart(n(val), n(avant), mieux)}`);
  if (detail?.length) for (const d of detail.slice(0, 8)) console.log(`      · ${d}`);
  if (detail?.length > 8) console.log(`      · … et ${detail.length - 8} autres`);
};

console.log(`\nBilan de santé de CometSSH ${b.version} — ${b.date}`);
console.log(ref ? `Comparé à la référence du ${ref.date} (version ${ref.version})\n` : 'Pas encore de référence : npm run bilan -- --enregistrer pour en créer une.\n');
console.log('Taille');
ligne('Lignes côté serveur', b.lignesServeur, ref?.lignesServeur, 'bas');
ligne('Lignes côté interface', b.lignesInterface, ref?.lignesInterface, 'bas');
ligne(`Fichiers de plus de ${SEUIL_FICHIER} lignes`, b.grosFichiers.length, ref?.grosFichiers, 'bas', b.grosFichiers);
ligne(`Fonctions de plus de ${SEUIL_FONCTION} lignes`, b.longuesFonctions.length, ref?.longuesFonctions, 'bas', b.longuesFonctions);
ligne('Lignes de plus de 200 caractères', b.lignesTropLongues, ref?.lignesTropLongues, 'bas');
console.log('\nPièges');
ligne('Noms communs de l’interface', b.nomsCommuns, ref?.nomsCommuns, 'bas');
ligne('Noms communs déclarés deux fois', b.nomsEnDouble.length, ref?.nomsEnDouble, 'bas', b.nomsEnDouble);
ligne('Noms communs masqués localement', b.nomsMasques.length, ref?.nomsMasques, 'bas', b.nomsMasques);
ligne('« TODO / FIXME » dans le code', b.aFaire.length, ref?.aFaire, 'bas', b.aFaire);
console.log('\nDépendances et tests');
ligne('Failles connues (npm audit)', b.failles, ref?.failles, 'bas');
ligne('Dépendances avec une version plus récente', b.enRetard ? b.enRetard.length : null, ref?.enRetard, 'bas', b.enRetard);
ligne('Fichiers de tests', b.tests.files, ref?.tests?.files, 'haut');

const alertes = [b.nomsEnDouble.length && 'noms en double', b.nomsMasques.length && 'noms masqués', b.failles && 'failles connues'].filter(Boolean);
console.log(`\nVerdict : ${alertes.length ? 'à corriger : ' + alertes.join(', ') : 'rien d’urgent'}.` +
  (b.grosFichiers.length || b.longuesFonctions.length ? ' Les gros fichiers et longues fonctions sont à découper petit à petit.' : ''));

if (process.argv.includes('--enregistrer')) {
  fs.writeFileSync(REF, JSON.stringify(b, null, 2) + '\n');
  console.log(`Référence enregistrée : ${path.relative(a.ROOT, REF)}`);
}
