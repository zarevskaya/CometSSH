'use strict';
// Clé SSH de CometSSH : la partie publique et la commande d'installation, l'installation par CometSSH, nouvelle clé sur demande.
const { audit, unsealHost, findHost } = require('../store');
const { hostFields, execOnce, testConnection, sameTarget, noteSeen, NO_FP } = require('../ssh');
const { confirmed } = require('../confirm');
const appkey = require('../appkey');
const { probeAllowed, TOO_MANY_PROBES } = require('../sessions');

module.exports = router => {
  router.get('/api/appkey', ({ send }) => send(200, appkey.info()));

  /* Facultatif : CometSSH installe lui-même sa clé sur un serveur, avec le mot de passe de celui-ci (saisi, ou déjà
     enregistré pour cette même cible). Le mot de passe ne sert qu'à cette connexion et n'est pas enregistré ici.
     Ensuite, une connexion avec la clé vérifie que le serveur l'accepte bien. */
  router.post('/api/appkey/install', async ({ req, send, body, sid }) => {
    const fields = hostFields({ ...body, name: String(body.name || '').trim() || body.address });
    if (!fields) return send(400, { error: 'Adresse, port et utilisateur requis' });
    if (!probeAllowed(sid)) return send(429, TOO_MANY_PROBES);
    const stored = findHost(body.id), same = sameTarget(stored, fields);
    let password = typeof body.password === 'string' && body.password.length <= 16384 ? body.password : '';
    if (!password && same) {
      if (!stored.fp) return send(200, { ok: false, error: NO_FP });   // mot de passe enregistré : seulement vers la clé confirmée
      try { password = unsealHost(stored).password || ''; } catch {}
    }
    if (!password) return send(400, { error: 'Saisissez le mot de passe du serveur', field: 'installPassword' });
    const expected = same ? stored.fp : undefined;
    const r = await execOnce(fields, { password }, expected, appkey.info().command);
    if (!r.ok) { audit(req, 'installation de la clé CometSSH échouée', fields.name); return send(200, { ok: false, fp: r.fp, error: /authentication methods failed/i.test(r.error) ? 'mot de passe refusé par le serveur' : r.error }); }
    if (r.code !== 0) {
      audit(req, 'installation de la clé CometSSH échouée', fields.name);
      return send(200, { ok: false, fp: r.fp, error: `la commande a échoué sur le serveur${r.stderr ? ` (${r.stderr})` : ''}` });
    }
    const t = await testConnection(fields, { appKey: true }, r.fp);
    audit(req, t.ok ? 'clé CometSSH installée' : 'clé CometSSH installée mais refusée', fields.name);
    if (!t.ok) return send(200, { ok: false, fp: r.fp, error: `clé ajoutée, mais le serveur la refuse (${t.error}). Vérifiez que PubkeyAuthentication n’est pas désactivé dans /etc/ssh/sshd_config` });
    noteSeen(sid, fields, r.fp);
    send(200, { ok: true, fp: r.fp, known: !!expected && r.fp === expected });
  });

  // Remplacer la clé : les serveurs qui utilisaient l'ancienne refuseront CometSSH tant que la nouvelle n'y est pas.
  router.post('/api/appkey/regenerate', async ctx => {
    if (!await confirmed(ctx)) return;
    appkey.generate();
    const r = appkey.info();
    audit(ctx.req, 'clé CometSSH remplacée', r.used ? `${r.used} serveur${r.used > 1 ? 's' : ''} à mettre à jour` : '');
    ctx.send(200, r);
  });
};
