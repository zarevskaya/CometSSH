'use strict';
// Paramètres › Compte et Sécurité : identifiant, mot de passe, 2FA, sessions actives, accès réseau.
const qrcode = require('qrcode-generator');
const { RULES, validPassword } = require('../util');
const config = require('../config');
const { isHttps, proxyStatus } = require('../net');
const { db, save, seal, audit } = require('../store');
const auth = require('../auth');
const webauthn = require('../webauthn');
const sessions = require('../sessions');
const { verify, factor, TOO_MANY } = require('../confirm');

const NOT_ACTIVE = { error: 'La double authentification n’est pas active' };

module.exports = router => {
  router.get('/api/account', ({ req, send, sid }) => {
    const a = db.admin;
    send(200, {
      user: a?.user || null, mode: a ? 'account' : 'password', totp: !!a?.totp,
      passkeys: webauthn.listPasskeys(), passkeyEligible: webauthn.eligible(req),
      lock: db.loginLock || null, recoveryLeft: a?.recovery?.length ?? 0, sessions: sessions.list(sid), policy: sessions.policy(),
      network: { weakKey: config.WEAK_KEY, domain: config.DOMAIN || null, https: isHttps(req), allow: config.allowList, proxy: proxyStatus(req) },
    });
  });

  router.put('/api/account', async ctx => {
    const { req, send, body, sid } = ctx, a = db.admin;
    const user = body.username === undefined ? a?.user : String(body.username).trim();
    const pw = body.password ? String(body.password) : null;
    if (!user || !RULES.username.test(user)) return send(400, { error: RULES.usernameHelp, field: 'username' });
    if (pw !== null && !validPassword(pw)) return send(400, { error: `Nouveau mot de passe : ${RULES.passwordMin} caractères minimum`, field: 'password' });
    if (!a && !pw) return send(400, { error: 'Choisissez un mot de passe pour créer le compte', field: 'password' });
    if (a && user === a.user && !pw) return send(400, { error: 'Aucune modification' });
    if (!await verify(ctx) || !factor(ctx)) return;
    const changes = [];
    if (!a) { db.admin = { user, ...await auth.hashPassword(pw) }; changes.push('compte créé'); }
    else {
      if (user !== a.user) { changes.push(`identifiant : ${a.user} → ${user}`); a.user = user; }
      if (pw) { Object.assign(a, await auth.hashPassword(pw)); changes.push('mot de passe changé'); }
    }
    const closed = pw ? sessions.endOthers(sid) : 0;   // nouveau mot de passe : les autres appareils sont déconnectés
    save(); audit(req, 'compte modifié', changes.join(', '));
    send(200, { user, closed });
  });

  router.post('/api/account/2fa/start', async ctx => {
    const { send, sid } = ctx, a = db.admin;
    if (!a) return send(409, { error: 'Créez d’abord un compte avec identifiant (section Compte)' });
    if (a.totp) return send(409, { error: 'La double authentification est déjà active' });
    if (!await verify(ctx)) return;
    const secret = auth.newTotpSecret();
    sessions.pendingTotp.set(sid, { secret, until: Date.now() + 6e5 });
    const uri = `otpauth://totp/${encodeURIComponent('CometSSH:' + a.user)}?secret=${secret}&issuer=CometSSH&algorithm=SHA1&digits=6&period=30`;
    const qr = qrcode(0, 'M'); qr.addData(uri); qr.make();
    send(200, { secret, uri, svg: qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }) });
  });

  router.post('/api/account/2fa/enable', ({ req, send, body, sid, limited, failed }) => {
    const a = db.admin, p = sessions.pendingTotp.get(sid);
    if (!a || !p || p.until < Date.now()) return send(409, { error: 'Délai dépassé : recommencez l’activation' });
    if (limited()) return send(429, TOO_MANY);
    const step = auth.totpStep(p.secret, String(body.code || '').replace(/\s/g, ''));
    if (step === null) { failed(); return send(401, { error: 'Code incorrect : vérifiez l’heure de votre téléphone et réessayez', field: 'code' }); }
    sessions.pendingTotp.delete(sid);
    a.totp = seal({ secret: p.secret }); a.totpLast = step;
    const codes = auth.issueRecoveryCodes(), closed = sessions.endOthers(sid);
    save(); audit(req, 'double authentification activée');
    send(200, { codes, closed });
  });

  router.post('/api/account/2fa/disable', async ctx => {
    if (!db.admin?.totp) return ctx.send(409, NOT_ACTIVE);
    if (!await verify(ctx) || !factor(ctx)) return;
    const a = db.admin;
    delete a.totp; delete a.totpLast; delete a.recovery;
    save(); audit(ctx.req, 'double authentification désactivée');
    ctx.send(200);
  });

  router.post('/api/account/2fa/recovery', async ctx => {
    if (!db.admin?.totp) return ctx.send(409, NOT_ACTIVE);
    if (!await verify(ctx) || !factor(ctx)) return;
    const codes = auth.issueRecoveryCodes(); save(); audit(ctx.req, 'codes de secours régénérés');
    ctx.send(200, { codes });
  });

  router.post('/api/account/sessions/revoke', ({ req, send, body, sid }) => {
    const n = body.id === 'others' ? sessions.endOthers(sid) : sessions.endByPublicId(body.id, sid);
    audit(req, 'sessions fermées', String(n));
    send(200, { closed: n });
  });

  // Passkeys (WebAuthn) : ajout et suppression protégés par confirmation d'identité (mot de passe + 2FA).
  router.post('/api/account/passkeys/start', async ctx => {
    if (!await verify(ctx) || !factor(ctx)) return;
    try {
      const options = await webauthn.startRegistration(ctx.req, ctx.sid);
      ctx.send(200, { options });
    } catch (e) {
      ctx.send(400, { error: e.message });
    }
  });

  router.post('/api/account/passkeys/finish', async ({ req, send, body, sid }) => {
    try {
      const pk = await webauthn.finishRegistration(req, sid, body.response, body.name);
      audit(req, 'passkey ajoutée', pk.name);
      send(201, pk);
    } catch (e) {
      send(400, { error: e.message });
    }
  });

  router.post('/api/account/passkeys/remove', async ctx => {
    if (!await verify(ctx) || !factor(ctx)) return;
    const removed = webauthn.removePasskey(String(ctx.body.id || ''));
    if (!removed) return ctx.send(404, { error: 'Passkey introuvable' });
    audit(ctx.req, 'passkey supprimée', removed.name);
    ctx.send(200, { ok: true });
  });
};
