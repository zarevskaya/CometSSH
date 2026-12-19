'use strict';
/* CometSSH installé comme application : ce script ne garde en mémoire que la page « injoignable » et son icône.
   Tout le reste (interface, API, terminaux) passe toujours par le réseau : rien de vos serveurs n'est stocké sur l'appareil,
   et une mise à jour de CometSSH est vue tout de suite. */
const CACHE = 'cometssh-hors-ligne-1';
const KEEP = ['/offline.html', '/brand/logo.webp'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(KEEP)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Seule l'ouverture d'une page est surveillée : si le réseau ne répond pas, la page « injoignable » s'affiche.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.mode !== 'navigate' || req.method !== 'GET' || new URL(req.url).pathname.startsWith('/api/')) return;
  e.respondWith(fetch(req).catch(() => caches.match('/offline.html')));
});
