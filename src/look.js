'use strict';
// Apparence d'un serveur dans la liste : une icône, ou une à deux lettres (les initiales par défaut), sur une couleur
// (par défaut, une teinte tirée de son nom). Définie ici une seule fois : le serveur valide avec, l'interface la reçoit
// en tête de app.js (voir assets.js).
const LOOK_ICONS = [
  'server', 'hdd', 'database', 'cloud', 'router', 'network', 'cpu', 'cube', 'shield', 'globe',
  'monitor', 'laptop', 'board', 'phone', 'printer', 'camera',
  'home', 'bulb', 'tv', 'film', 'music', 'game', 'thermo',
  'terminal', 'brackets', 'git', 'mail', 'lock', 'archive', 'download', 'flask', 'rocket', 'bolt', 'chart', 'bot', 'star', 'heart',
];
// [identifiant, nom, teinte, saturation relative]
const LOOK_COLORS = [
  ['rouge', 'Rouge', 0, 1], ['corail', 'Corail', 14, 1], ['orange', 'Orange', 28, 1], ['ambre', 'Ambre', 42, 1],
  ['citron', 'Citron', 62, .9], ['vert', 'Vert', 130, .85], ['emeraude', 'Émeraude', 155, 1], ['turquoise', 'Turquoise', 175, 1],
  ['cyan', 'Cyan', 192, 1], ['bleu', 'Bleu', 214, 1], ['indigo', 'Indigo', 236, 1], ['violet', 'Violet', 262, 1],
  ['mauve', 'Mauve', 290, 1], ['rose', 'Rose', 328, 1], ['ardoise', 'Ardoise', 215, .18],
];
const TEXT = /^[\p{L}\p{N}]{1,2}$/u;

// null : apparence par défaut. undefined : valeur invalide.
function cleanLook(v) {
  if (v === null) return null;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out = {};
  if (v.icon != null) { if (!LOOK_ICONS.includes(v.icon)) return undefined; out.icon = v.icon; }
  if (v.text != null && v.text !== '') { const t = String(v.text).trim(); if (!TEXT.test(t)) return undefined; out.text = t.toUpperCase(); }
  if (v.color != null) { if (!LOOK_COLORS.some(c => c[0] === v.color)) return undefined; out.color = v.color; }
  if (out.icon && out.text) return undefined;
  return Object.keys(out).length ? out : null;
}

// Groupes de serveurs, réglés dans Paramètres › Groupes : un nom, et un dossier coloré ou une icône (couleur facultative).
// L'ordre de la liste est celui de la colonne de gauche. Un groupe peut exister sans serveur.
const GROUP_MAX = 60, GROUP_NAME = 100;
function cleanGroupLook(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  if (v.color != null && !LOOK_COLORS.some(c => c[0] === v.color)) return undefined;
  if (v.kind === 'folder') return { kind: 'folder', color: v.color || 'bleu' };
  if (v.kind === 'icon' && LOOK_ICONS.includes(v.icon)) return { kind: 'icon', icon: v.icon, ...(v.color && { color: v.color }) };
  return undefined;
}
const groupName = v => typeof v === 'string' && v.trim() && v.trim().length <= GROUP_NAME ? v.trim().replace(/\s+/g, ' ') : null;
// Liste nettoyée, ou undefined si invalide (nom vide ou en double, apparence inconnue, trop de groupes).
function cleanGroups(v) {
  if (!Array.isArray(v) || v.length > GROUP_MAX) return undefined;
  const seen = new Set(), out = [];
  for (const g of v) {
    const name = groupName(g?.name), look = cleanGroupLook(g?.look);
    if (!name || !look || seen.has(name.toLowerCase())) return undefined;
    seen.add(name.toLowerCase());
    out.push({ name, look });
  }
  return out;
}

// Nom de groupe saisi dans une fiche : espaces normalisés, et l'écriture du groupe réglé s'il existe (« maison » → « Maison »).
const sameGroup = (a, b) => String(a).trim().replace(/\s+/g, ' ').toLowerCase() === String(b).trim().replace(/\s+/g, ' ').toLowerCase();
const canonicalGroup = (name, groups = []) => { const n = String(name || '').trim().replace(/\s+/g, ' '); return n && (groups.find(g => sameGroup(g.name, n))?.name || n); };

module.exports = { LOOK_ICONS, LOOK_COLORS, cleanLook, cleanGroups, groupName, sameGroup, canonicalGroup, GROUP_MAX };
