'use strict';
/* Analyse du code de CometSSH, sans dépendance : utilisée par le bilan de santé (npm run bilan)
   et par le test-garde-fou (test/36-garde-fou.test.js).
   Les fichiers de l'interface (public/js/NN-*.js) sont assemblés en un seul script : leurs noms de premier niveau
   (const, let, function…) sont communs à tous. Une variable locale ou un paramètre du même nom « masque » le nom commun
   dans sa fonction : c'est ce qui avait cassé la restauration en 0.8.3 (une variable locale « load »). */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const rel = p => path.relative(ROOT, p);
const list = (dir, re) => fs.readdirSync(path.join(ROOT, dir)).filter(f => re.test(f)).sort().map(f => path.join(ROOT, dir, f));
const clientFiles = () => list('public/js', /^\d+-[\w-]+\.js$/);
const serverFiles = () => [...list('src', /\.js$/), ...list('src/routes', /\.js$/), path.join(ROOT, 'server.js')];

/* Remplace commentaires, textes et expressions régulières par des espaces (les retours à la ligne sont gardés) :
   le reste de l'analyse ne voit plus que le code. Les ${…} des textes `…` restent du code. */
function blank(src) {
  const out = src.split(''); let i = 0; const n = src.length; const tpl = [];   // profondeur d'accolades dans chaque ${
  const wipe = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' '; };
  const prevSig = k => { while (k >= 0 && /\s/.test(src[k])) k--; return k < 0 ? '' : src[k]; };
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { const e = src.indexOf('\n', i); const j = e < 0 ? n : e; wipe(i, j); i = j; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); const j = e < 0 ? n : e + 2; wipe(i, j); i = j; continue; }
    if (c === '"' || c === "'") { let j = i + 1; while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1; wipe(i + 1, j); i = j + 1; continue; }
    if (c === '`' || (c === '}' && tpl.length && tpl.at(-1) === 0)) {
      if (c === '}') tpl.pop();
      let j = i + 1;
      while (j < n && src[j] !== '`' && !(src[j] === '$' && src[j + 1] === '{')) j += src[j] === '\\' ? 2 : 1;
      wipe(i + 1, j);
      if (src[j] === '$') { tpl.push(0); i = j + 2; } else i = j + 1;
      continue;
    }
    if (c === '/' && /^[(,=:[!&|?{};+\-*%<>~^]?$/.test(prevSig(i - 1)) && !/[\w$)\]]/.test(prevSig(i - 1))) {   // expression régulière
      let j = i + 1, cls = false;
      while (j < n && src[j] !== '\n' && (cls || src[j] !== '/')) { if (src[j] === '\\') j++; else if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false; j++; }
      wipe(i + 1, j); i = j + 1; continue;
    }
    if (tpl.length) { if (c === '{') tpl[tpl.length - 1]++; else if (c === '}') tpl[tpl.length - 1]--; }
    i++;
  }
  return out.join('');
}

// Noms déclarés au premier niveau d'un fichier de l'interface.
function topNames(code) {
  return [...code.matchAll(/^(?:const|let|var|function\*?|async function|class)\s+([A-Za-z_$][\w$]*)/gm)].map(m => m[1]);
}

// Noms d'une liste de déclarations ou de paramètres : « a, { b, c: d }, [e], f = 1, ...g » → a b d e f g
function bindingNames(s) {
  const names = [];
  let depth = 0, cur = '';
  const flush = () => {
    const t = cur.replace(/=.*$/s, '').trim(); cur = '';
    if (!t) return;
    if (/^[{[]/.test(t)) return names.push(...bindingNames(t.slice(1, -1)));
    const m = /^(?:\.\.\.)?(?:[\w$]+\s*:\s*)?(?:\.\.\.)?([A-Za-z_$][\w$]*)$/.exec(t);
    if (m) names.push(m[1]);
    else if (/^[\w$]+\s*:\s*[{[]/.test(t)) names.push(...bindingNames(t.replace(/^[\w$]+\s*:\s*/, '').slice(1, -1)));
  };
  for (const ch of s) {
    if ('{[('.includes(ch)) depth++;
    if ('}])'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) flush(); else cur += ch;
  }
  flush();
  return names;
}

// Noms locaux (déclarations indentées, paramètres) qui reprennent un nom commun de l'interface.
function shadowing() {
  const files = clientFiles().map(f => ({ f, code: blank(fs.readFileSync(f, 'utf8')) }));
  const globals = new Map();
  for (const { f, code } of files) for (const n of topNames(code)) globals.set(n, [...(globals.get(n) || []), rel(f)]);
  const duplicates = [...globals].filter(([, fs2]) => fs2.length > 1).map(([name, where]) => ({ name, where }));
  const found = [];
  for (const { f, code } of files) {
    const lines = code.split('\n');
    const at = idx => code.slice(0, idx).split('\n').length;
    const add = (name, idx, kind) => { if (globals.has(name)) found.push({ name, file: rel(f), line: at(idx), kind, text: lines[at(idx) - 1].trim().slice(0, 100) }); };
    for (const m of code.matchAll(/^[ \t]+(?:const|let|var)\s+([^;]+?)\s*(?:=(?!=)|;|$)/gm)) for (const n of bindingNames(m[1])) add(n, m.index, 'variable');
    for (const m of code.matchAll(/\bfor\s*\(\s*(?:const|let|var)\s+([^;]+?)\s+(?:of|in)\b/g)) for (const n of bindingNames(m[1])) add(n, m.index, 'variable');
    for (const m of code.matchAll(/\bfunction\s*\*?\s*[\w$]*\s*\(([^)]*)\)/g)) for (const n of bindingNames(m[1])) add(n, m.index, 'paramètre');
    for (const m of code.matchAll(/(?:^|[^\w$.])\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*=>/g)) for (const n of bindingNames(m[1])) add(n, m.index, 'paramètre');
    for (const m of code.matchAll(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=>/g)) add(m[1], m.index, 'paramètre');
    for (const m of code.matchAll(/\bcatch\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/g)) add(m[1], m.index, 'variable');
  }
  // Une même déclaration peut être trouvée deux fois (ex. paramètre unique d'une flèche) : une seule fois chacune.
  const seen = new Set();
  return { globals: globals.size, duplicates, shadows: found.filter(s => { const k = `${s.file}:${s.line}:${s.name}`; return !seen.has(k) && seen.add(k); }) };
}

// Fonctions nommées (function x, x = function, x = (…) =>, méthodes x(…) {) avec leur longueur en lignes.
function functions(file) {
  const code = blank(fs.readFileSync(file, 'utf8')), out = [];
  const starts = /(?:\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{|\b([A-Za-z_$][\w$]*)\s*[:=]\s*(?:async\s*)?(?:function\b[^{]*|\([^()]*(?:\([^()]*\)[^()]*)*\)\s*=>\s*|[A-Za-z_$][\w$]*\s*=>\s*)\{|^\s+(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^()]*\)\s*\{)/gm;
  for (const m of code.matchAll(starts)) {
    const name = m[1] || m[2] || m[3];
    if (['if', 'for', 'while', 'switch', 'catch', 'with'].includes(name)) continue;
    let depth = 0, i = m.index + m[0].length - 1;
    for (; i < code.length; i++) { if (code[i] === '{') depth++; else if (code[i] === '}' && --depth === 0) break; }
    const from = code.slice(0, m.index).split('\n').length, to = code.slice(0, i).split('\n').length;
    out.push({ name, file: rel(file), line: from, lines: to - from + 1 });
  }
  return out;
}

function sizes() {
  const count = f => fs.readFileSync(f, 'utf8').split('\n').length;
  const longLines = f => fs.readFileSync(f, 'utf8').split('\n').filter(l => l.length > 200).length;
  const all = [...serverFiles(), ...clientFiles(), path.join(ROOT, 'public/style.css'), path.join(ROOT, 'public/index.html')];
  return all.map(f => ({ file: rel(f), lines: count(f), longLines: /\.js$/.test(f) ? longLines(f) : 0 }));
}

function todos() {
  const found = [];
  for (const f of [...serverFiles(), ...clientFiles()]) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (/\b(TODO|FIXME|HACK)\b/.test(l)) found.push({ file: rel(f), line: i + 1, text: l.trim().slice(0, 100) }); });
  }
  return found;
}

function tests() {
  const files = list('test', /\.test\.js$/);
  return { files: files.length, cases: files.reduce((n, f) => n + (fs.readFileSync(f, 'utf8').match(/^test\(/gm) || []).length, 0) };
}

module.exports = { ROOT, clientFiles, serverFiles, blank, bindingNames, shadowing, functions, sizes, todos, tests };
