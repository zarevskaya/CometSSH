/* ---------- Phrases de passe : solidité estimée et générateur ----------
   Estimation prudente, faite dans le navigateur (rien n'est envoyé) : on compte ce qu'il faudrait deviner, en pénalisant
   les motifs que les outils d'attaque essaient d'abord (suites de clavier, années, mots courants, « Majuscule…123! »).
   Générateur : des mots inventés prononçables (syllabes tirées au hasard par crypto.getRandomValues), faciles à retenir
   et à taper, par exemple « tamori-vekula-sopine-dafuro-benita-47 » : environ 100 bits de hasard réel. La jauge
   l'affiche « Très solide » : pour une phrase générée, le hasard est connu exactement ; une phrase tapée est estimée. */
const PH_COMMON = ['motdepasse', 'password', 'azerty', 'qwerty', 'bastion', 'cometssh', 'comet', 'admin', 'soleil', 'bonjour', 'iloveyou', 'jetaime', 'secret', 'login', 'welcome', 'root', 'chouchou', 'doudou', 'marseille', 'paris'];
const PH_SEQ = ['azertyuiop', 'qsdfghjklm', 'wxcvbn', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'abcdefghijklmnopqrstuvwxyz', '01234567890'];
function phraseStrength(p) {
  if (!p) return { score: 0, bits: 0, level: 'none', label: '', tips: [] };
  const tips = [], low = p.toLowerCase();
  const tokens = p.split(/[\s\-_.,;:+/]+/).filter(Boolean);
  let bits;
  if (tokens.length >= 3 && tokens.filter(t => /^\p{L}+$/u.test(t)).length >= tokens.length - 1) {
    // Phrase de plusieurs mots : chaque mot compte comme un tirage dans un vocabulaire (au plus ~12 bits par mot).
    bits = tokens.reduce((n, t) => n + (/^\d+$/.test(t) ? Math.min(t.length * 3.3, 12) : t.length < 3 ? 3 : Math.min(t.length * 4.7, 12)), 0);
  } else {
    let charset = 0;
    if (/[a-z]/.test(p)) charset += 26;
    if (/[A-Z]/.test(p)) charset += 26;
    if (/\d/.test(p)) charset += 10;
    if (/[^\w\s]/.test(p)) charset += 33;
    if (/[^\x00-\x7f]/.test(p)) charset += 40;
    bits = [...p].length * Math.log2(Math.max(charset, 2)) * 0.6;   // un humain ne tire pas ses caractères au hasard
  }
  if (PH_COMMON.some(w => low.includes(w))) { bits -= 15; tips.push('contient un mot très courant'); }
  if (PH_SEQ.some(s => { for (let i = 0; i + 4 <= s.length; i++) if (low.includes(s.slice(i, i + 4))) return true; return false; })) { bits -= 12; tips.push('suite de clavier ou de chiffres'); }
  if (/(19|20)\d\d/.test(p)) { bits -= 8; tips.push('contient une année'); }
  if (/(.)\1\1/.test(p)) { bits -= 8; tips.push('caractères répétés'); }
  if (/^[A-Z][A-Za-z]+\d+[^\w\s]*$/.test(p)) { bits -= 12; tips.push('motif courant : majuscule, mot, chiffres'); }
  const uniq = new Set(low).size;
  if (uniq < 6) { bits = Math.min(bits, uniq * 4); tips.push('trop peu de caractères différents'); }
  bits = Math.max(0, Math.round(bits));
  const strength = bits < 35 ? 'weak' : bits < 55 ? 'fair' : bits < 75 ? 'good' : 'great';
  const label = { weak: 'Faible', fair: 'Moyenne', good: 'Solide', great: 'Très solide' }[strength];
  return { bits, level: strength, label, score: { weak: 1, fair: 2, good: 3, great: 4 }[strength], tips };
}
// Entier aléatoire sans biais dans [0, n[.
function randBelow(n) {
  const buf = new Uint32Array(1), lim = Math.floor(0x100000000 / n) * n;
  do crypto.getRandomValues(buf); while (buf[0] >= lim);
  return buf[0] % n;
}
const PH_CONS = 'bdfgjklmnprstvz', PH_VOW = 'aeiou';
// Hasard réel d'une phrase générée : chaque syllabe est un tirage parmi 15 × 5, le nombre parmi 90.
const generatedBits = (words = 5, syllables = 3) => Math.floor(words * syllables * Math.log2(PH_CONS.length * PH_VOW.length) + Math.log2(90));
function generatePhrase(words = 5, syllables = 3) {
  const word = () => Array.from({ length: syllables }, () => PH_CONS[randBelow(PH_CONS.length)] + PH_VOW[randBelow(PH_VOW.length)]).join('');
  return [...Array.from({ length: words }, word), String(10 + randBelow(90))].join('-');
}

/* Champ « phrase de passe » + confirmation, avec jauge, conseils, affichage en clair et bouton « Générer ».
   Renvoie { box, pass, pass2, check() } : check() donne un message d'erreur, ou '' si tout va bien. */
function phraseFields({ min = 10 } = {}) {
  const pass = el('input', { type: 'password', autocomplete: 'new-password', placeholder: `${min} caractères minimum`, spellcheck: false });
  const pass2 = el('input', { type: 'password', autocomplete: 'new-password', spellcheck: false });
  const bar = el('div', { className: 'ps-bar' }, ...[1, 2, 3, 4].map(() => el('i')));
  const label = el('strong', { className: 'ps-label' }), tip = el('span', { className: 'ps-tip' });
  const meterEl = el('div', { className: 'ps-meter', 'aria-live': 'polite' }, bar, el('div', { className: 'ps-text' }, label, tip));
  const showBtn = el('button', { type: 'button', className: 'link ps-show', textContent: 'Afficher' });
  const genBtn = el('button', { type: 'button', className: 'btn sm' }, icon('key'), el('span', { textContent: 'Générer une phrase solide' }));
  const copyBtn = el('button', { type: 'button', className: 'btn sm', hidden: true }, icon('copy'), el('span', { textContent: 'Copier' }));
  const genNote = el('p', { className: 'ps-gen', hidden: true });
  let generated = null;   // phrase tirée par « Générer » : son hasard est connu exactement, pas besoin de l'estimer
  const strength = () => pass.value && pass.value === generated
    ? { bits: generatedBits(), level: 'great', label: 'Très solide', score: 4, tips: [], exact: true } : phraseStrength(pass.value);
  const setShown = on => { pass.type = pass2.type = on ? 'text' : 'password'; showBtn.textContent = on ? 'Masquer' : 'Afficher'; };
  showBtn.onclick = () => setShown(pass.type === 'password');
  function paint() {
    const s = strength();
    meterEl.className = 'ps-meter ' + s.level;
    [...bar.children].forEach((x, i) => x.classList.toggle('on', i < s.score));
    label.textContent = s.label;
    tip.textContent = !pass.value ? 'Plusieurs mots au hasard, ou « Générer » : longue et facile à retenir.'
      : s.level === 'weak' ? 'Trop facile à deviner' + (s.tips.length ? ' : ' + s.tips.join(', ') : '') + '. Allongez-la, ou utilisez « Générer ».'
      : s.level === 'fair' ? 'Correcte, mais une phrase plus longue serait plus sûre' + (s.tips.length ? ' (' + s.tips.join(', ') + ')' : '') + '.'
      : s.exact ? `Générée au hasard : environ ${s.bits} bits, impossible à deviner, même avec beaucoup de puissance de calcul. Gardez-la en lieu sûr.`
      : s.level === 'good' ? 'Bonne phrase de passe.' : 'Excellente phrase de passe.';
  }
  pass.addEventListener('input', () => { genNote.hidden = copyBtn.hidden = true; paint(); });
  genBtn.onclick = () => {
    const p = generatePhrase();
    generated = p; pass.value = pass2.value = p; setShown(true); paint();
    copyBtn.hidden = false; genNote.hidden = false;
    genNote.textContent = 'Phrase générée et remplie dans les deux champs. Notez-la maintenant (gestionnaire de mots de passe, ou papier rangé à l’abri) : elle ne sera plus affichée ensuite.';
  };
  copyBtn.onclick = () => copyText(pass.value, 'Phrase de passe copiée');
  const box = el('div', { className: 'ps' },
    el('div', { className: 'grid2' }, fieldEl('Phrase de passe', pass), fieldEl('Confirmation', pass2)),
    meterEl,
    el('div', { className: 'ps-acts' }, genBtn, copyBtn, showBtn),
    genNote);
  paint();
  return {
    box, pass, pass2,
    clear() { generated = null; pass.value = pass2.value = ''; setShown(false); genNote.hidden = copyBtn.hidden = true; paint(); },
    check() {
      if (pass.value.length < min) return `La phrase de passe doit faire au moins ${min} caractères.`;
      if (strength().level === 'weak') return 'Phrase de passe trop faible : allongez-la, ou utilisez « Générer une phrase solide ».';
      if (pass.value !== pass2.value) return 'Les deux phrases de passe ne correspondent pas.';
      return '';
    },
  };
}
