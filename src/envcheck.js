'use strict';
/* Règles des réglages réseau du fichier .env : utilisées au démarrage (src/config.js, qui s'arrête sur une erreur)
   et par l'assistant .env des Paramètres (qui affiche l'erreur). Une seule définition : un .env préparé par
   l'assistant démarre forcément. Chaque fonction renvoie { value } ou { error }. */
const net = require('net');
const { words, cidrList } = require('./util');

const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}(:\d{1,5})?$/;
const NAME_RE = /^(\*\.)?[a-z0-9.-]+$/;

// DOMAIN : « https://ssh.mondomaine.fr/ » est ramené à « ssh.mondomaine.fr ».
function checkDomain(raw) {
  const value = String(raw || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (value && !DOMAIN_RE.test(value)) return { value, error: `DOMAIN invalide : « ${String(raw).trim()} ». Attendu : un nom comme ssh.mondomaine.fr` };
  return { value };
}

// SSH_ALLOW : adresses, plages et noms (« *.mondomaine.fr » accepté).
function checkAllow(raw) {
  const list = words(raw), ips = [], names = [];
  for (const w of list) (net.isIP(w.split('/')[0]) ? ips : names).push(w.toLowerCase());
  const bad = names.find(n => !NAME_RE.test(n));
  if (bad) return { error: `SSH_ALLOW : « ${bad} » n'est ni une adresse, ni une plage, ni un nom` };
  try { cidrList(ips, 'SSH_ALLOW'); } catch (e) { return { error: e.message }; }
  return { value: list, ips, names };
}

// TRUST_PROXY : vide, 1/0 (et synonymes), ou des adresses et plages.
const PROXY_ALL_WORDS = ['1', 'true', 'yes', 'oui'], PROXY_NONE_WORDS = ['0', 'false', 'no', 'non'];
function checkProxy(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (!value || PROXY_ALL_WORDS.includes(value) || PROXY_NONE_WORDS.includes(value)) return { value };
  try { cidrList(words(value), 'TRUST_PROXY'); } catch (e) { return { value, error: e.message }; }
  return { value };
}

/* Fichier .env complet à partir des réponses de l'assistant (Paramètres › Sécurité › Accès réseau).
   Renvoie { errors } (champ → message), ou { text, vars, command }. La clé de chiffrement (et l'APP_PASSWORD de l'ancien
   mode) n'y figurent jamais : ils ne quittent pas la machine. « command » est à coller sur la machine, dans le dossier de
   CometSSH : elle reprend ces lignes dans le .env actuel (voir envCommand). keepAppPassword : ancien mode. */
const PORT_RE = /^\d{1,5}$/, ID_RE = /^\d{1,10}$/, PROJECT_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;
function buildEnv(a = {}, { keepAppPassword = false } = {}) {
  const errors = {}, s = v => typeof v === 'string' ? v.trim() : '';
  const access = ['lan', 'vpn', 'domain'].includes(a.access) ? a.access : 'lan';
  const proxy = ['docker', 'host', 'other'].includes(a.proxy) ? a.proxy : 'docker';
  const vars = {};
  if (access === 'domain') {
    const d = checkDomain(a.domain);
    if (!d.value) errors.domain = 'Indiquez votre nom de domaine, par exemple ssh.mondomaine.fr';
    else if (d.error) errors.domain = d.error.replace(/^DOMAIN invalide : « .* »\. Attendu : /, 'Attendu : ');
    else vars.DOMAIN = d.value;
    if (proxy === 'other') {
      const p = checkProxy(a.proxyIp);
      if (!s(a.proxyIp)) errors.proxyIp = 'Indiquez l’adresse de la machine qui fait le proxy, par exemple 192.168.1.2';
      else if (p.error || PROXY_ALL_WORDS.includes(p.value) || PROXY_NONE_WORDS.includes(p.value)) errors.proxyIp = p.error ? p.error.replace(/^TRUST_PROXY : /, '') : 'Une adresse comme 192.168.1.2';
      else vars.TRUST_PROXY = words(p.value).join(', ');   // une seule ligne, quoi qu'on ait collé (comme SSH_ALLOW)
    }
    if (proxy === 'host' && a.bindLocal === true) vars.BIND = '127.0.0.1';
  }
  const allow = s(a.allowList);
  if (a.allow === 'list') {
    const c = checkAllow(allow);
    if (!allow) errors.allowList = 'Ajoutez au moins une adresse, une plage ou un nom, ou choisissez « Tous »';
    else if (c.error) errors.allowList = c.error.replace(/^SSH_ALLOW : /, '');
    else vars.SSH_ALLOW = c.value.join(', ');
  }
  const port = s(a.port) || '3077', puid = s(a.puid) || '1000', pgid = s(a.pgid) || '1000', name = s(a.name).toLowerCase();
  if (!PORT_RE.test(port) || +port < 1 || +port > 65535) errors.port = 'Un nombre entre 1 et 65535';
  if (!ID_RE.test(puid)) errors.puid = 'Un nombre, par exemple 1000';
  if (!ID_RE.test(pgid)) errors.pgid = 'Un nombre, par exemple 1000';
  if (name && !PROJECT_RE.test(name)) errors.name = 'Minuscules, chiffres et tirets, par exemple cometssh-test';
  if (Object.keys(errors).length) return { errors };

  const L = ['# Fichier .env de CometSSH, préparé par l’assistant (Paramètres › Sécurité). Protégez-le : chmod 600 .env', '',
    '# Clé de chiffrement des identifiants : ne la changez pas, sans elle ils sont illisibles. Gardez une copie de ce fichier.',
    KEY_LINE, '', '# Propriétaire du dossier data/ (commande id sur la machine)', `PUID=${puid}`, `PGID=${pgid}`];
  vars.PUID = puid; vars.PGID = pgid;
  const acc = [];
  if (port !== '3077') { acc.push(`PORT=${port}`); vars.PORT = port; }
  if (vars.BIND) acc.push('# Joignable uniquement depuis la machine elle-même : le reverse proxy doit viser http://127.0.0.1:' + port, 'BIND=127.0.0.1');
  if (vars.DOMAIN) acc.push('# Servi en HTTPS par un reverse proxy : seul ce nom est accepté', `DOMAIN=${vars.DOMAIN}`);
  if (vars.TRUST_PROXY) acc.push('# Le reverse proxy est sur une autre machine : seule elle peut annoncer l’adresse des visiteurs', `TRUST_PROXY=${vars.TRUST_PROXY}`);
  if (acc.length) L.push('', '# --- Accès', ...acc);
  if (vars.SSH_ALLOW) L.push('', '# --- Serveurs que CometSSH a le droit de joindre', `SSH_ALLOW=${vars.SSH_ALLOW}`);
  if (keepAppPassword) L.push('', '# Ancien mode (mot de passe unique), gardé tant qu’aucun compte n’existe', PASSWORD_LINE);
  if (name) { L.push('', '# Deuxième installation sur la même machine', `CONTAINER_NAME=${name}`, `COMPOSE_PROJECT_NAME=${name}`); vars.CONTAINER_NAME = vars.COMPOSE_PROJECT_NAME = name; }
  const text = L.join('\n') + '\n';
  return { text, vars, command: envCommand(text) };
}

/* Commande à coller sur la machine, dans le dossier de CometSSH (sh, bash, zsh). Elle :
   - ne fait rien hors du bon dossier (un .env avec une ligne MASTER_KEY) ;
   - sauvegarde l'ancien fichier en .env.bak (droits 600) ;
   - écrit le nouveau .env (droits 600) en y reprenant, depuis l'ancien, la ligne MASTER_KEY (et APP_PASSWORD) telle quelle.
   Le texte du fichier passe par un « here-document » entre apostrophes : aucun $, ` ou \ n'y est interprété. Les valeurs ont
   déjà été vérifiées (domaine, adresses, nombres) ; on refuse en plus tout caractère de contrôle et le mot de fin. */
const KEY_LINE = 'MASTER_KEY=(reprise de votre .env actuel)';
const PASSWORD_LINE = 'APP_PASSWORD=(reprise de votre .env actuel)';
const EOT = 'FIN_ENV_COMETSSH';
const KEEP = { [KEY_LINE]: 'MASTER_KEY', [PASSWORD_LINE]: 'APP_PASSWORD' };
function envCommand(text) {
  const lines = text.replace(/\n$/, '').split('\n');
  if (lines.some(l => l === EOT || /[\x00-\x08\x0b-\x1f\x7f]/.test(l))) throw new Error('contenu du .env inattendu');
  const grep = name => `grep -E '^[[:space:]]*${name}[[:space:]]*=' .env.bak | tail -n 1`;
  const parts = [], chunk = [];
  const flush = () => { if (chunk.length) { parts.push(`cat <<'${EOT}'`, ...chunk, EOT); chunk.length = 0; } };
  for (const l of lines) { if (KEEP[l]) { flush(); parts.push(grep(KEEP[l])); } else chunk.push(l); }
  flush();
  return [
    `if [ -f .env ] && grep -Eq '^[[:space:]]*MASTER_KEY[[:space:]]*=' .env && (umask 077 && cp .env .env.bak && chmod 600 .env.bak && {`,
    ...parts,
    `} > .env.new && mv -f .env.new .env && chmod 600 .env); then`,
    `  echo "OK : .env mis à jour, clé de chiffrement conservée. Ancien fichier : .env.bak"`,
    `else`,
    `  rm -f .env.new; echo "Rien n’a été modifié : lancez cette commande dans le dossier de CometSSH (celui qui contient le fichier .env avec la ligne MASTER_KEY)." >&2; false`,
    `fi`].join('\n');
}

module.exports = { buildEnv, checkDomain, checkAllow, checkProxy, PROXY_ALL_WORDS, PROXY_NONE_WORDS };
