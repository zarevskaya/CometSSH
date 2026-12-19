'use strict';
// Fonds d'écran : application (session ouverte) et page de connexion (lecture publique). Voir src/wallpaper.js.
const fs = require('fs');
const { save, audit } = require('../store');
const wp = require('../wallpaper');

module.exports = router => {
  router.get('/api/wallpaper', ({ res, send }) => {
    const m = wp.current('app');
    if (!m) return send(404, { error: 'Aucun fond d’écran' });
    res.writeHead(200, { 'Content-Type': m.type, 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Disposition': 'inline' });
    fs.createReadStream(wp.FILE).on('error', () => res.destroy()).pipe(res);
  });

  router.put('/api/wallpaper', ({ req, send, body }) => {
    const img = wp.decode(body.data);
    if (img.error) return send(img.status || 400, { error: img.error });
    const fond = wp.install(img, 'app');
    save();
    audit(req, 'fond d’écran changé', `${img.type.replace('image/', '').toUpperCase()}, ${Math.max(1, Math.round(img.buf.length / 1024))} Ko`);
    send(200, { fond });
  }, { maxBody: 8 * 1024 * 1024 });

  router.delete('/api/wallpaper', ({ req, send }) => {
    const had = !!wp.current('app');
    wp.remove('app');
    save();
    if (had) audit(req, 'fond d’écran retiré');
    send(200, { fond: null });
  });

  router.get('/api/wallpaper/login', ({ res, send }) => {
    const m = wp.current('login');
    if (!m) return send(404, { error: 'Aucun fond d’écran de connexion' });
    res.writeHead(200, { 'Content-Type': m.type, 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Disposition': 'inline' });
    fs.createReadStream(wp.FILE_LOGIN).on('error', () => res.destroy()).pipe(res);
  }, { public: true });

  router.put('/api/wallpaper/login', ({ req, send, body }) => {
    const img = wp.decode(body.data);
    if (img.error) return send(img.status || 400, { error: img.error });
    const fondConnexion = wp.install(img, 'login');
    save();
    audit(req, 'fond d’écran de connexion changé', `${img.type.replace('image/', '').toUpperCase()}, ${Math.max(1, Math.round(img.buf.length / 1024))} Ko`);
    send(200, { fondConnexion });
  }, { maxBody: 8 * 1024 * 1024 });

  router.delete('/api/wallpaper/login', ({ req, send }) => {
    const had = !!wp.current('login');
    wp.remove('login');
    save();
    if (had) audit(req, 'fond d’écran de connexion retiré');
    send(200, { fondConnexion: null });
  });
};
