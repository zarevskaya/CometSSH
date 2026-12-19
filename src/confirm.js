'use strict';
// Confirmation d'identité avant une action sensible : mot de passe actuel, puis code 2FA si elle est active.
// Chaque fonction répond elle-même en cas de refus et renvoie false.
const { db, save, audit } = require('./store');
const auth = require('./auth');

const TOO_MANY = { error: 'Trop d’essais, réessayez dans 15 minutes' };

async function verify({ req, send, body, attempt, failed, succeeded }) {
  if (!attempt()) { send(429, TOO_MANY); return false; }      // compté avant le calcul (voir sessions.limiter)
  let ok;
  try { ok = await auth.checkPassword(String(body.current || '')); }
  catch (e) { if (!e.busy) throw e; succeeded(); send(503, { error: e.message }); return false; }
  if (!ok) { failed(); audit(req, 'mot de passe actuel refusé'); send(401, { error: 'Mot de passe actuel incorrect', field: 'current' }); }
  else succeeded();
  return ok;
}
function factor({ send, body, failed }) {
  if (!db.admin?.totp) return true;
  // Le code utilisé (TOTP rejoué, code de secours consommé) est enregistré aussitôt : il ne resservira pas après un redémarrage.
  if (auth.checkSecondFactor(body.code)) { save(); return true; }
  failed(); send(401, { error: 'Code de vérification incorrect', field: 'code' });
  return false;
}
// Les deux à la suite : pour les actions qui exigent toujours les deux facteurs.
const confirmed = async ctx => await verify(ctx) && factor(ctx);

module.exports = { verify, factor, confirmed, TOO_MANY };
