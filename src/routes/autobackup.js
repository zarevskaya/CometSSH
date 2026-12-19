'use strict';
/* Sauvegarde automatique (src/autobackup.js) : réglages, « Sauvegarder maintenant », liste et téléchargement des fichiers.
   Activer, changer ou couper demande le mot de passe (et la 2FA) : la phrase de passe protège tous les identifiants. */
const fs = require('fs');
const { audit } = require('../store');
const { confirmed } = require('../confirm');
const auto = require('../autobackup');

module.exports = router => {
  router.get('/api/autobackup', ({ send }) => send(200, auto.view()));

  router.put('/api/autobackup', async ctx => {
    const { req, send, body } = ctx;
    if (!await confirmed(ctx)) return;
    const r = auto.configure(body || {});
    if (r.error) return send(400, { error: r.error, ...(r.field && { field: r.field }) });
    const v = r.value;
    audit(req, v.enabled ? 'sauvegarde automatique réglée' : 'sauvegarde automatique coupée',
      v.enabled ? `${v.every === 'hours' ? `toutes les ${v.hours} h` : (v.every === 'week' ? 'chaque semaine' : 'chaque jour') + ' à ' + v.at}, ${v.keep} gardée(s)` : '');
    // Juste activée (ou nouvelle phrase) : une première sauvegarde tout de suite, pour vérifier que tout marche.
    if (r.first) await auto.run(null, 'à l’activation');
    send(200, auto.view());
  });

  router.post('/api/autobackup/run', async ({ send }) => {
    if (!auto.enabled()) return send(400, { error: 'Activez d’abord la sauvegarde automatique' });
    await auto.run(null, 'demandée');
    send(200, auto.view());
  });

  router.get('/api/autobackup/file', ({ req, res, send, q }) => {
    const p = auto.fileFor(q.get('name'));
    if (!p) return send(404, { error: 'Sauvegarde introuvable' });
    audit(req, 'sauvegarde automatique téléchargée', q.get('name'));
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="${q.get('name')}"` });
    fs.createReadStream(p).on('error', () => res.destroy()).pipe(res);
  });
};
