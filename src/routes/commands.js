'use strict';
// Commandes enregistrées (src/commands.js) : liste, ajout, modification, suppression, lancement sur plusieurs serveurs.
const { db, save, audit, findHost } = require('../store');
const { confirmed } = require('../confirm');
const commands = require('../commands');
const { validId } = require('../util');

const list = () => (Array.isArray(db.settings.commands) ? db.settings.commands : []);
const ID = /^\/api\/commands\/([\w-]+)$/;

module.exports = router => {
  router.get('/api/commands', ({ send }) => send(200, list()));

  router.post('/api/commands', ({ req, send, body }) => {
    const v = commands.check(body);
    if (v.error) return send(400, v);
    if (list().length >= commands.MAX) return send(400, { error: `${commands.MAX} commandes au plus` });
    db.settings.commands = [...list(), { id: commands.newId(), ...v.value }]; save();
    audit(req, 'commande enregistrée', v.value.name);
    send(201, list());
  });

  router.put(ID, ({ req, send, body, params: [id] }) => {
    const c = validId(id) && list().find(x => x.id === id);
    if (!c) return send(404, { error: 'Commande introuvable' });
    const v = commands.check(body);
    if (v.error) return send(400, v);
    Object.assign(c, v.value); save();
    audit(req, 'commande enregistrée', v.value.name);
    send(200, list());
  });

  router.delete(ID, ({ req, send, params: [id] }) => {
    const c = validId(id) && list().find(x => x.id === id);
    if (!c) return send(404, { error: 'Commande introuvable' });
    db.settings.commands = list().filter(x => x.id !== id); save();
    audit(req, 'commande supprimée', c.name);
    send(200, list());
  });

  // Sur plusieurs serveurs : mot de passe (et 2FA) d'abord, comme toute action qui agit sur les serveurs en votre nom.
  router.post(/^\/api\/commands\/([\w-]+)\/run$/, async ctx => {
    const { req, send, body, params: [id] } = ctx;
    const c = validId(id) && list().find(x => x.id === id);
    if (!c) return send(404, { error: 'Commande introuvable' });
    const ids = Array.isArray(body.hostIds) ? [...new Set(body.hostIds.filter(x => typeof x === 'string'))] : [];
    const hosts = ids.map(findHost);
    if (!ids.length || hosts.some(h => !h)) return send(400, { error: ids.length ? 'Serveur introuvable' : 'Choisissez au moins un serveur' });
    const t = Number.isInteger(body.timeout) && body.timeout >= 1 && body.timeout <= 600 ? body.timeout * 1000 : 55e3;   // sous les 60 s qu'un reverse proxy laisse souvent à une requête
    if (!await confirmed(ctx)) return;
    audit(req, 'commande lancée', `${c.name} · ${hosts.map(h => h.name).join(', ')}`);
    send(200, { command: c, results: await commands.runMany(hosts, c.cmd, t) });
  });
};
