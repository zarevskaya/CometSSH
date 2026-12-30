'use strict';
// Session courante, réglages (thème, mode clair/sombre, ambiance, densité, animations, fonds, identité, halos, durée des sessions) et journal d'activité.
const { db, save, audit, recentLog } = require('../store');
const sessions = require('../sessions');
const { cleanGroups } = require('../look');
const leave = require('../leave');

const EXPLICIT_THEMES = ['jade', 'ocean', 'indigo', 'amethyst', 'rose', 'coral', 'amber', 'glacier'];
const THEMES = ['auto', ...EXPLICIT_THEMES];
const MODES = ['dark', 'light', 'auto'];
const DENSITIES = ['comfortable', 'compact'];
// Thèmes visuels (Sombre + déclinaison Claire assortie). Graphite = le thème d'origine.
const AMBIANCES = ['graphite', 'noir', 'nuit', 'moka', 'catppuccin', 'gruvbox', 'nord', 'tokyo', 'dracula', 'rose-pine', 'forest'];
// Animations de fond (catalogue unifié 11 choix). Ciel = celle d'origine.
const ANIMATIONS = ['ciel', 'reseau', 'aurore', 'lucioles', 'pluie', 'halo', 'vagues', 'grille', 'prisme', 'neige', 'aucune'];
const OPEN_MODES = ['term', 'files', 'both', 'split'];
// Catalogue de personnalisation commun à CometSSH, Dockage et Cloud (mêmes identifiants partout).
// Teinte des panneaux (fond de l'interface), fonds prédéfinis (application et page de connexion), couleur des icônes, effet des barres de progression.
const SURFACES = ['default', 'accent', 'navy', 'indigo', 'emerald', 'amber', 'rose', 'carbon'];
const BG_PRESETS = ['none', 'aurora', 'mesh', 'sunset', 'ocean', 'forest', 'cosmos', 'grid', 'dots'];
const ITEM_COLORS = ['accent', 'amber', 'sky', 'violet', 'emerald', 'cyan', 'rose', 'slate'];
const PROGRESS_FX = ['aucun', 'shimmer', 'pulse', 'rayures', 'flux', 'neon'];

const cleanBrand = (v, max) => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\x00-\x1f\x7f]/g, '').trim();
  return s.length > max ? null : s;
};

// Halos de lumière, réglables séparément : page de connexion, icônes des serveurs. Ancien réglage : un booléen pour tout.
const fondView = () => ({
  fondSombre: db.settings.fondSombre ?? 30,
  fondFlou: db.settings.fondFlou ?? 0,
  loginFondSombre: db.settings.loginFondSombre ?? 30,
  loginFondFlou: db.settings.loginFondFlou ?? 0,
  fondConnexion: require('../wallpaper').current('login'),
});
const appearanceView = () => ({
  theme: THEMES.includes(db.settings.theme) ? db.settings.theme : 'auto',
  uiMode: MODES.includes(db.settings.uiMode) ? db.settings.uiMode : 'dark',
  ambiance: AMBIANCES.includes(db.settings.ambiance) ? db.settings.ambiance : 'graphite',
  densite: DENSITIES.includes(db.settings.densite) ? db.settings.densite : 'comfortable',
  transparence: db.settings.transparence || 0,
  transparenceConnexion: db.settings.transparenceConnexion ?? 85,
  animation: db.settings.animation || 'ciel',
  loginAnimation: db.settings.loginAnimation || 'meme',
  loginTheme: db.settings.loginTheme || 'meme',
  appName: db.settings.appName || '',
  subtitle: db.settings.subtitle || '',
  surface: SURFACES.includes(db.settings.surface) ? db.settings.surface : 'default',
  bgPreset: BG_PRESETS.includes(db.settings.bgPreset) ? db.settings.bgPreset : 'none',
  loginBgPreset: db.settings.loginBgPreset === 'meme' || BG_PRESETS.includes(db.settings.loginBgPreset) ? db.settings.loginBgPreset : 'meme',
  itemColor: ITEM_COLORS.includes(db.settings.itemColor) ? db.settings.itemColor : 'accent',
  progress: PROGRESS_FX.includes(db.settings.progress) ? db.settings.progress : 'shimmer',
  ...fondView(),
  glow: glowOf(db.settings.glow),
});
const leaveOpts = () => ({ leave: db.settings.leave || 'keep', reopen: db.settings.reopen === true });
const glowOf = v => v === false ? { login: false, hosts: false } : v && typeof v === 'object' ? { login: v.login, hosts: v.hosts } : { login: true, hosts: true };

// Réglage → valeurs permises. Ajouter un réglage = ajouter une ligne ici.
const SETTINGS = {
  theme: { ok: v => THEMES.includes(v), error: 'Thème inconnu' },
  uiMode: { ok: v => MODES.includes(v), error: 'Mode d’affichage inconnu' },
  ambiance: { ok: v => AMBIANCES.includes(v), error: 'Ambiance inconnue' },
  densite: { ok: v => DENSITIES.includes(v), error: 'Densité inconnue' },
  // Transparence des fenêtres, en % : 0 (opaque) à 60, par pas de 5.
  transparence: { ok: v => Number.isInteger(v) && v >= 0 && v <= 60 && v % 5 === 0, error: 'Transparence invalide (0 à 60 %)' },
  // Transparence de la carte de connexion, en % : 0 (opaque) à 100 (totale, sans flou), par pas de 5 (85 % par défaut).
  transparenceConnexion: { ok: v => Number.isInteger(v) && v >= 0 && v <= 100 && v % 5 === 0, error: 'Transparence de connexion invalide (0 à 100 %)' },
  // Fond d'écran : assombrissement (0 à 80 %, par pas de 5) et flou (0 à 20 px) pour garder le texte lisible.
  fondSombre: { ok: v => Number.isInteger(v) && v >= 0 && v <= 80 && v % 5 === 0, error: 'Assombrissement invalide (0 à 80 %)' },
  fondFlou: { ok: v => Number.isInteger(v) && v >= 0 && v <= 24, error: 'Flou invalide (0 à 24)' },
  loginFondSombre: { ok: v => Number.isInteger(v) && v >= 0 && v <= 80 && v % 5 === 0, error: 'Assombrissement connexion invalide (0 à 80 %)' },
  loginFondFlou: { ok: v => Number.isInteger(v) && v >= 0 && v <= 24, error: 'Flou connexion invalide (0 à 24)' },
  surface: { ok: v => SURFACES.includes(v), error: 'Teinte des panneaux inconnue' },
  bgPreset: { ok: v => BG_PRESETS.includes(v), error: 'Fond prédéfini inconnu' },
  loginBgPreset: { ok: v => v === 'meme' || BG_PRESETS.includes(v), error: 'Fond de connexion inconnu' },
  itemColor: { ok: v => ITEM_COLORS.includes(v), error: 'Couleur des icônes inconnue' },
  progress: { ok: v => PROGRESS_FX.includes(v), error: 'Effet de barre de progression inconnu' },
  // Image du fond d'écran : envoyée par /api/wallpaper ; ici pour la sauvegarde et la restauration.
  fondEcran: { ok: v => !!v && typeof v === 'object' && !require('../wallpaper').decode(v.data).error, clean: v => require('../wallpaper').decode(v.data),
    export: () => require('../wallpaper').exportImage('app'), apply: img => require('../wallpaper').install(img, 'app'), error: 'Fond d’écran invalide', internal: true },
  fondConnexion: { ok: v => !!v && typeof v === 'object' && !require('../wallpaper').decode(v.data).error, clean: v => require('../wallpaper').decode(v.data),
    export: () => require('../wallpaper').exportImage('login'), apply: img => require('../wallpaper').install(img, 'login'), error: 'Fond d’écran de connexion invalide', internal: true },
  animation: { ok: v => ANIMATIONS.includes(v), error: 'Animation inconnue' },
  loginAnimation: { ok: v => v === 'meme' || ANIMATIONS.includes(v), error: 'Animation de connexion inconnue' },
  loginTheme: { ok: v => v === 'meme' || THEMES.includes(v), error: 'Thème de connexion inconnu' },
  appName: { ok: v => cleanBrand(v, 48) !== null, clean: v => cleanBrand(v, 48), error: 'Nom d’application invalide (48 caractères max)' },
  subtitle: { ok: v => cleanBrand(v, 64) !== null, clean: v => cleanBrand(v, 64), error: 'Sous-titre invalide (64 caractères max)' },
  idle: { ok: v => sessions.IDLE_CHOICES.includes(v), error: 'Durée d’inactivité invalide' },
  maxHours: { ok: v => sessions.MAX_CHOICES.includes(v), error: 'Durée de session invalide' },
  openDefault: { ok: v => OPEN_MODES.includes(v), error: 'Choix d’ouverture invalide' },
  // En quittant l'application : garder les terminaux 2 min (rechargement, veille, coupure) ou tout fermer.
  leave: { ok: v => ['keep', 'close'].includes(v), error: 'Choix invalide pour la fermeture' },
  // À l'ouverture suivante : rouvrir les onglets comme on les a laissés (mémorisés sur l'appareil).
  reopen: { ok: v => typeof v === 'boolean', error: 'Choix invalide pour la réouverture' },
  glow: { ok: v => typeof v === 'boolean' || (!!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 2
    && typeof v.login === 'boolean' && typeof v.hosts === 'boolean'), error: 'Valeur invalide pour les halos de lumière' },
  // Groupes : modifiés par PUT /api/groups (qui déplace aussi les serveurs) ; ici pour la sauvegarde et la restauration.
  groups: { ok: v => cleanGroups(v) !== undefined, clean: cleanGroups, error: 'Groupes invalides', internal: true },
  // Commandes enregistrées : modifiées par /api/commands ; ici pour la sauvegarde et la restauration.
  commands: { ok: v => require('../commands').clean(v) !== undefined, clean: v => require('../commands').clean(v), error: 'Commandes invalides', internal: true },
};

module.exports = router => {
  router.get('/api/me', ({ send, sid }) => {
    const s = sessions.get(sid);
    send(200, { user: db.admin?.user || null, idle: sessions.policy().idle, ends: sessions.sessionEnd(s), seen: s.seen, openDefault: db.settings.openDefault || 'term', groups: db.settings.groups || [], fond: require('../wallpaper').current('app'), fondConnexion: require('../wallpaper').current('login'), ...leaveOpts() });
  });

  router.get('/api/log', ({ send }) => send(200, recentLog(100)));

  // La page part (fermeture ou rechargement) : avec « Tout fermer », terminaux et SFTP fermés après un court délai.
  router.post('/api/leave', ({ send, sid }) => { if (db.settings.leave === 'close') leave.leave(sid); send(204); });

  router.put('/api/settings', ({ req, send, body }) => {
    const changed = Object.keys(SETTINGS).filter(k => body[k] !== undefined && !SETTINGS[k].internal);
    for (const k of changed) if (!SETTINGS[k].ok(body[k])) return send(400, { error: SETTINGS[k].error });
    for (const k of changed) db.settings[k] = SETTINGS[k].clean ? SETTINGS[k].clean(body[k]) : body[k];
    save();
    const p = sessions.policy();
    if (changed.includes('idle') || changed.includes('maxHours'))
      audit(req, 'durée des sessions modifiée', `inactivité ${p.idle || '∞'} min, max ${p.maxHours} h`);
    send(200, { ...appearanceView(), openDefault: db.settings.openDefault || 'term', ...leaveOpts(), ...p });
  });
};
module.exports.SETTINGS = SETTINGS;   // utilisé aussi par la restauration d'une sauvegarde
module.exports.OPEN_MODES = OPEN_MODES;
module.exports.CATALOGUE = { SURFACES, BG_PRESETS, ITEM_COLORS, PROGRESS_FX };
module.exports.glowOf = glowOf;
module.exports.fondView = fondView;
module.exports.appearanceView = appearanceView;
