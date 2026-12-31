'use strict';
const { appearanceView } = require('./settings');
// Statut public, première installation, connexion et déconnexion.
const { RULES, validPassword } = require('../util');
const fs = require('fs'), path = require('path');
const { DATA, db, save, audit, record } = require('../store');
const auth = require('../auth');
const webauthn = require('../webauthn');
const sessions = require('../sessions');
const { verify, factor } = require('../confirm');

const TOO_MANY = { error: 'Trop d’essais, réessayez dans 15 minutes' };

/* Limite par COMPTE, en plus de celle par adresse (faille #2 de l'audit) : un attaquant aux nombreuses adresses est arrêté.
   - Au-delà de 10 échecs en 15 minutes, le compte est VERROUILLÉ pour les appareils inconnus, même avec le bon mot de passe
     (choix de l'utilisateur). Un appareil qui s'est déjà connecté avec succès ces 30 derniers jours entre toujours : un
     attaquant ne peut donc pas empêcher le vrai utilisateur de se connecter depuis chez lui.
   - Le verrou est gardé (db.json, il survit à un redémarrage) jusqu'au déblocage : bouton dans Paramètres › Sécurité, ou
     fichier data/debloquer créé sur le serveur (docker exec cometssh touch data/debloquer).
   - Les appareils connus restent limités : 5 essais par adresse, et une vérification toutes les 2 secondes au plus.
   Comme par adresse, l'essai est compté à son arrivée et rendu s'il réussit ; une connexion réussie remet le compteur à zéro. */
const KNOWN_DAYS = 30, KNOWN_MAX = 20, UNLOCK_FILE = path.join(DATA, 'debloquer');
const LOCKED = { error: 'Compte verrouillé après de nombreux essais ratés. Connectez-vous depuis un appareil déjà utilisé, puis débloquez-le dans Paramètres › Sécurité ; ou, sur le serveur : docker exec cometssh touch data/debloquer' };
const knownIp = ip => { const t = db.knownIps?.[ip]; return !!t && Date.now() - t < KNOWN_DAYS * 86400e3; };
function rememberIp(ip) {
  if (!ip) return;
  const now = Date.now(), list = Object.entries({ ...db.knownIps, [ip]: now })
    .filter(([, t]) => now - t < KNOWN_DAYS * 86400e3).sort((a, b) => b[1] - a[1]).slice(0, KNOWN_MAX);
  db.knownIps = Object.fromEntries(list);
}
function unlock(why) {
  if (!db.loginLock) return false;
  db.loginLock = null; accountGood(); save();
  record('compte débloqué', why);
  console.log(`Compte débloqué (${why}).`);
  return true;
}
// Fichier de déblocage déposé sur le serveur : lu à chaque essai pendant le verrou, puis supprimé.
function unlockFileFound() {
  try { fs.unlinkSync(UNLOCK_FILE); } catch { return false; }
  return unlock('fichier data/debloquer');
}
function lockAccount(ip) {
  if (db.loginLock) return;
  db.loginLock = { since: Date.now(), n: accountTries.n, ip };
  save();
  record('compte verrouillé', `${accountTries.n} échecs en 15 min`, ip);
  console.log(`ATTENTION : compte verrouillé pour les nouveaux appareils après ${accountTries.n} échecs de connexion (dernier : ${ip}).`
    + ' Débloquer : Paramètres › Sécurité depuis un appareil déjà connecté, ou docker exec cometssh touch data/debloquer');
}
const ASK_CODE = { error: 'Saisissez le code de votre application d’authentification', otp: true };
const WRONG_2FA = { error: 'Identifiant, mot de passe ou code incorrect. Vérifiez le code, ou revenez au mot de passe.', otp: true };
const ACCOUNT_FREE = 10, ACCOUNT_GAP = 2000, ACCOUNT_WAIT_MAX = 5, ACCOUNT_WINDOW = 15 * 60e3;
let accountTries = { n: 0, since: 0 }, accountNext = 0, accountWaiting = 0;
const BUSY_ACCOUNT = { error: 'Trop d’essais sur ce compte en ce moment : réessayez dans quelques secondes' };
async function accountTurn() {
  const now = Date.now();
  if (now - accountTries.since > ACCOUNT_WINDOW) accountTries = { n: 0, since: now };
  accountTries.n++;
  if (accountTries.n <= ACCOUNT_FREE) return true;
  if (accountTries.n === ACCOUNT_FREE + 1) record('connexions ralenties', 'nombreux échecs sur le compte');
  if (accountWaiting >= ACCOUNT_WAIT_MAX) { accountTries.n--; return false; }
  const at = Math.max(now, accountNext); accountNext = at + ACCOUNT_GAP;
  accountWaiting++;
  try { await new Promise(r => setTimeout(r, at - now)); } finally { accountWaiting--; }
  return true;
}
function accountGood() { accountTries = { n: 0, since: Date.now() }; accountNext = 0; }

module.exports = router => {
  // Déblocage depuis une session ouverte (appareil connu) : mot de passe (et code 2FA) redemandés.
  router.post('/api/account/unlock', async ctx => {
    if (!db.loginLock) return ctx.send(200, {});
    if (!await verify(ctx) || !factor(ctx)) return;
    unlock('depuis Paramètres › Sécurité');
    ctx.send(200, {});
  });

  // État public : installation à faire, session active, mode de connexion, apparence (pour la page de connexion).
  router.get('/api/status', ({ req, send }) =>
    send(200, { setup: auth.setup.pending(), loggedIn: sessions.authed(req), mode: db.admin ? 'account' : 'password',
      rdpAvailable: require('../rdpgw').enabled(), passkeys: webauthn.hasPasskeys(), ...appearanceView() }),
  { public: true });

  router.post('/api/setup', async ({ req, send, body, ip, limited, failed }) => {
    if (!auth.setup.pending()) return send(409, { error: 'L’installation est déjà terminée' });
    if (limited()) return send(429, TOO_MANY);
    if (!auth.setup.check(body.code)) {
      failed(); audit(req, 'code d’installation refusé');
      return send(401, { error: 'Code d’installation incorrect. Il est affiché dans les journaux du serveur.' });
    }
    const user = String(body.username || '').trim();
    if (!RULES.username.test(user)) return send(400, { error: RULES.usernameHelp });
    if (!validPassword(body.password)) return send(400, { error: `Mot de passe : ${RULES.passwordMin} caractères minimum` });
    db.admin = { user, ...await auth.hashPassword(body.password) };
    auth.setup.done(); save();
    audit(req, 'compte administrateur créé', user);
    return send(200, {}, { 'Set-Cookie': sessions.start(req, ip) });
  }, { public: true });

  router.post('/api/login', async ({ req, send, body, ip, attempt, failed, succeeded }) => {
    if (auth.setup.pending()) return send(409, { error: 'Installation à terminer', setup: true });
    if (!attempt()) return send(429, TOO_MANY);                 // compté avant le calcul (voir sessions.limiter)
    // Compte verrouillé : un appareil inconnu est refusé sans examen (ni compté contre son adresse).
    if (db.loginLock && !knownIp(ip) && !unlockFileFound()) { succeeded(); return send(423, LOCKED); }
    /* Double authentification active, sans code : on le demande SANS vérifier le mot de passe. La réponse est donc la même que
       le mot de passe soit bon ou faux (F3 de l'audit : sinon elle confirmerait un mot de passe trouvé). Rien n'est compté. */
    if (db.admin?.totp && !body.otp) { succeeded(); return send(401, ASK_CODE); }
    if (!await accountTurn()) { succeeded(); return send(429, BUSY_ACCOUNT); }
    let good;
    try { good = await auth.checkPassword(body.password, body.username); }
    catch (e) { if (!e.busy) throw e; succeeded(); accountTries.n--; return send(503, { error: e.message }); }   // trop d'essais en cours : rien n'a été vérifié
    if (!good) {
      failed(); audit(req, 'échec de connexion', db.admin ? String(body.username || '').slice(0, 32) : '');
      if (accountTries.n >= ACCOUNT_FREE) lockAccount(ip);
      // Avec la 2FA : même message que pour un mauvais code (le code n'est pas vérifié, un code de secours n'est pas consommé).
      return send(401, db.admin?.totp ? WRONG_2FA : { error: db.admin ? 'Identifiant ou mot de passe incorrect' : 'Mot de passe incorrect' });
    }
    if (db.admin?.totp) {
      const how = auth.checkSecondFactor(body.otp);
      if (!how) {
        failed(); audit(req, 'code 2FA refusé', db.admin.user);
        if (accountTries.n >= ACCOUNT_FREE) lockAccount(ip);
        return send(401, WRONG_2FA);
      }
      save();
      if (how === 'recovery') audit(req, 'code de secours utilisé', `${db.admin.recovery.length} restant(s)`);
    }
    succeeded(); accountGood(); rememberIp(ip);
    await auth.upgradeHash(body.password).catch(e => console.error('conversion du mot de passe :', e.message));
    save();
    audit(req, 'connexion', db.admin?.user || '');
    return send(200, db.loginLock ? { locked: { since: db.loginLock.since, n: db.loginLock.n } } : {}, { 'Set-Cookie': sessions.start(req, ip) });
  }, { public: true });

  // Connexion par Passkey (WebAuthn) : remplace mot de passe + 2FA en une étape.
  router.post('/api/login/passkey/start', async ({ req, send, ip, limited }) => {
    if (auth.setup.pending()) return send(409, { error: 'Installation à terminer', setup: true });
    if (limited()) return send(429, TOO_MANY);
    if (db.loginLock && !knownIp(ip) && !unlockFileFound()) return send(423, LOCKED);
    try {
      const data = await webauthn.startAuthentication(req);
      return send(200, data);
    } catch (e) {
      return send(400, { error: e.message });
    }
  }, { public: true });

  router.post('/api/login/passkey/finish', async ({ req, send, body, ip, attempt, failed, succeeded }) => {
    if (auth.setup.pending()) return send(409, { error: 'Installation à terminer', setup: true });
    if (!attempt()) return send(429, TOO_MANY);
    if (db.loginLock && !knownIp(ip) && !unlockFileFound()) { succeeded(); return send(423, LOCKED); }
    try {
      const pk = await webauthn.finishAuthentication(req, String(body.challengeId || ''), body.response);
      succeeded(); accountGood(); rememberIp(ip); save();
      audit(req, 'connexion par passkey', `${db.admin?.user || ''} (${pk.name})`);
      return send(200, db.loginLock ? { locked: { since: db.loginLock.since, n: db.loginLock.n } } : {}, { 'Set-Cookie': sessions.start(req, ip) });
    } catch (e) {
      failed(); audit(req, 'passkey refusée', db.admin?.user || '');
      return send(401, { error: e.message || 'Authentification par passkey refusée' });
    }
  }, { public: true });

  router.post('/api/logout', ({ req, send, sid }) => {
    sessions.end(sid);
    return send(200, {}, { 'Set-Cookie': sessions.clearCookie(req) });
  });
};
