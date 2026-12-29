'use strict';
/* Aiguillage réseau pour les tests : une seule adresse (127.0.0.1:port), qui mène au vrai serveur ou à un autre
   (un « attaquant » qui intercepte le trafic sur le réseau local, par exemple par usurpation ARP). */
const net = require('net');
function aiguillage(port) {
  let target = port;
  const server = net.createServer(c => {
    const up = net.connect(target, '127.0.0.1');
    c.pipe(up).pipe(c);
    c.on('error', () => up.destroy()); up.on('error', () => c.destroy());
  });
  server.vers = p => { target = p; };
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok(server)));
}
module.exports = { aiguillage };
