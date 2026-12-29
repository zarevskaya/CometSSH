'use strict';
/* Chargé avant CometSSH (NODE_OPTIONS=--require) : les CLES_CASSEES premières clés ed25519 fabriquées par ssh2 sont des
   clés illisibles, comme ssh2 en produit d'elle-même environ une fois sur 200 (un octet en moins). */
const { utils } = require('ssh2');
const orig = utils.generateKeyPairSync;
let reste = +process.env.CLES_CASSEES || 0;
let cassee = null;
utils.generateKeyPairSync = (type, opts) => {
  if (reste <= 0 || type !== 'ed25519') return orig(type, opts);
  reste--;
  // Une vraie clé ratée de ssh2, tirée jusqu'à en obtenir une (une fois sur 200 environ).
  while (!cassee) { const k = orig('ed25519', opts); if (utils.parseKey(k.private) instanceof Error) cassee = k; }
  return cassee;
};
