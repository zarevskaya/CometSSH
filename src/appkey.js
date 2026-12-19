'use strict';
/* Clé SSH propre à CometSSH (ed25519).
   Créée au premier besoin. La partie privée reste dans data/db.json, chiffrée comme les identifiants, et ne sort
   jamais de CometSSH (sauf dans une sauvegarde avec identifiants, elle-même chiffrée). Seule la partie publique est
   affichée, avec la commande à lancer une fois sur chaque serveur. Un serveur qui l'utilise a { appKey: true } dans
   ses identifiants : pour la lui retirer, on efface sa ligne dans ~/.ssh/authorized_keys de ce serveur. */
const { utils } = require('ssh2');
const { db, save, seal, unseal, unsealHost } = require('./store');
const { sha, sq } = require('./util');

const COMMENT = 'cometssh';
// Commentaire limité à [\w.@-] : jamais d'apostrophe ni d'espace (F2 de l'audit).
const ED25519 = /^ssh-ed25519 [A-Za-z0-9+/]+=* [\w.@-]+$/;

const install = (pub, priv, createdAt = new Date().toISOString()) => {
  db.appKey = { public: pub, secret: seal({ private: priv }), createdAt };
  save();
  return db.appKey;
};
/* ssh2 fabrique environ une fois sur 200 une clé illisible (un octet en moins) : chaque clé est vérifiée, et refaite au besoin. */
function generate() {
  for (let i = 0; i < 20; i++) {
    const k = utils.generateKeyPairSync('ed25519', { comment: COMMENT });
    if (validKey({ public: k.public.trim(), private: k.private })) return install(k.public.trim(), k.private);
  }
  throw new Error('Impossible de créer une clé CometSSH valide');
}
const ensure = () => db.appKey || generate();
const privateKey = () => (db.appKey ? unseal(db.appKey.secret).private : null);

// Empreinte telle que l'affiche ssh-keygen -l : utile pour reconnaître la clé dans authorized_keys.
const fingerprint = pub => 'SHA256:' + sha(Buffer.from(pub.split(' ')[1], 'base64')).toString('base64').replace(/=+$/, '');
const usesAppKey = h => { try { return !!unsealHost(h).appKey; } catch { return false; } };
const usedBy = () => db.hosts.filter(usesAppKey).length;

// Une seule ligne à coller dans le terminal du serveur, connecté avec l'utilisateur que CometSSH utilisera.
// Elle crée ~/.ssh au besoin, n'ajoute pas la clé deux fois et remet les droits attendus par SSH.
// La clé est toujours protégée par sq() : même une clé piégée (db.json modifié) ne peut pas ajouter de commande (F2).
const command = pub => `mkdir -p ~/.ssh && chmod 700 ~/.ssh && (grep -qxF ${sq(pub)} ~/.ssh/authorized_keys 2>/dev/null || echo ${sq(pub)} >> ~/.ssh/authorized_keys) && chmod 600 ~/.ssh/authorized_keys`;

function info() {
  const k = ensure();
  return { public: k.public, fingerprint: fingerprint(k.public), createdAt: k.createdAt, command: command(k.public), used: usedBy(), ...(unusable() && { broken: true }) };
}

// Pour la sauvegarde (avec identifiants, chiffrée) et sa restauration.
const exportKey = () => (db.appKey ? { public: db.appKey.public, private: privateKey(), createdAt: db.appKey.createdAt } : null);
function validKey(k) {
  if (!k || typeof k !== 'object' || typeof k.public !== 'string' || typeof k.private !== 'string' || !ED25519.test(k.public)) return false;
  /* La partie publique doit être celle de la partie privée (F2) : sinon un fichier piégé ferait installer sur vos serveurs
     la clé publique de quelqu'un d'autre, qui en garde la clé privée. */
  try {
    const key = utils.parseKey(k.private);
    return key.type === 'ssh-ed25519' && key.getPublicSSH().toString('base64') === k.public.split(' ')[1];
  } catch { return false; }
}

/* Clé enregistrée illisible (créée avant cette vérification) : true. Une clé qu'on ne peut pas déchiffrer (MASTER_KEY
   changée) n'est pas « illisible » ici : on n'y touche surtout pas, elle redeviendra lisible avec la bonne clé. */
function unusable() {
  if (!db.appKey) return false;
  let priv;
  try { priv = privateKey(); } catch { return false; }
  return !validKey({ public: db.appKey.public, private: priv });
}
// Au démarrage : une clé illisible qui ne sert à aucun serveur est remplacée ; sinon elle est signalée (rien n'a jamais pu
// s'y connecter, mais la remplacer obligerait à relancer la commande sur ces serveurs : c'est à l'utilisateur de le faire).
if (unusable()) {
  if (!usedBy()) {
    generate();
    console.log('Clé CometSSH illisible (défaut de la bibliothèque ssh2) : remplacée par une nouvelle, aucun serveur ne l’utilisait.');
  } else console.log(`ATTENTION : Clé CometSSH illisible (défaut de la bibliothèque ssh2), utilisée par ${usedBy()} serveur(s) qui ne peuvent pas s’y connecter.\n`
    + '  Remplacez-la dans Paramètres › Connexions › Clé CometSSH, puis lancez la nouvelle commande sur ces serveurs.');
}

module.exports = { fingerprint, generate, ensure, info, privateKey, exportKey, validKey, install, usesAppKey, usedBy };
