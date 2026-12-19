'use strict';
/* Table des routes de l'API. Chaque route déclare sa méthode, son chemin (texte exact ou expression régulière
   dont les groupes deviennent ctx.params) et ses options :
     public : accessible sans session (connexion, installation…)
     raw    : corps de requête non lu (flux d'envoi de fichier)
     errors : transforme une erreur levée par la route en message pour l'interface
     maxBody: taille maximale du corps JSON (64 Ko par défaut) */
function createRouter() {
  const routes = [];
  const add = method => (pattern, handler, opts = {}) => { routes.push({ method, pattern, handler, ...opts }); };
  function match(method, path) {
    for (const r of routes) {
      if (r.method !== method) continue;
      if (typeof r.pattern === 'string') { if (r.pattern === path) return { route: r, params: [] }; continue; }
      const m = r.pattern.exec(path);
      if (m) return { route: r, params: m.slice(1) };
    }
    return null;
  }
  return { get: add('GET'), post: add('POST'), put: add('PUT'), delete: add('DELETE'), match };
}

module.exports = { createRouter };
