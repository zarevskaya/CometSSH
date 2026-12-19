'use strict';
/* Tableau de bord : métriques (CPU, RAM, disque) et analyse de sécurité des serveurs, lues par SSH en lecture seule,
   sur la connexion déjà ouverte pour l'explorateur (une par session web et par serveur). Rien n'est installé ni modifié
   sur les serveurs : de simples lectures de /proc, des journaux système et de la liste des ports en écoute. */
const net = require('net');
const { sshFor } = require('./sftp');
const { onHostChange } = require('./store');

// Lance un script sh (envoyé sur l'entrée standard, quel que soit le shell de l'utilisateur) et renvoie sa sortie.
function run(ssh, script, timeout = 20000, max = 4 << 20) {
  return new Promise((resolve, reject) => {
    ssh.exec('LC_ALL=C sh -s', (err, stream) => {
      if (err) return reject(err);
      const chunks = []; let size = 0, done = false;
      const finish = fn => { if (done) return; done = true; clearTimeout(timer); fn(); };
      const timer = setTimeout(() => finish(() => { stream.close(); reject(new Error('Délai dépassé')); }), timeout);
      stream.on('data', d => { if (size < max) { chunks.push(d); size += d.length; } });
      stream.stderr.on('data', () => {});
      stream.on('close', () => finish(() => resolve(Buffer.concat(chunks).toString('utf8'))));
      stream.end(script);
    });
  });
}
/* « @nom » en début de ligne ouvre une section ; renvoie { nom: [lignes] }.
   La sortie vient du serveur, peut-être compromis (M2 de l'audit) : chaque ligne est coupée à 2 Ko (une ligne de journal
   normale en fait quelques centaines d'octets) et une section garde au plus 20 000 lignes, comme le script les demande.
   L'analyse reste ainsi rapide, quelle que soit la réponse. */
const LINE_MAX = 2048, LINES_MAX = 20000;
function sections(out) {
  const s = Object.create(null); let cur = null;
  for (let line of out.split('\n')) {
    if (line.length > LINE_MAX) line = line.slice(0, LINE_MAX);
    const m = /^@(\w+)\s*(.*)$/.exec(line);
    if (m) { cur = m[1]; (s[cur] ||= []); if (m[2]) s[cur].push('@' + m[2]); continue; }
    if (cur && s[cur].length < LINES_MAX && line.trim()) s[cur].push(line);
  }
  return s;
}

/* ---------- Métriques ---------- */
const METRICS = `
echo @os; ( . /etc/os-release 2>/dev/null && echo "$PRETTY_NAME" ); uname -srm 2>/dev/null
echo @up; cat /proc/uptime 2>/dev/null
echo @load; cat /proc/loadavg 2>/dev/null
echo @cpus; nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo 2>/dev/null
echo @stat; head -n 1 /proc/stat 2>/dev/null; sleep 0.5; head -n 1 /proc/stat 2>/dev/null
echo @mem; grep -E '^(MemTotal|MemAvailable|MemFree|Buffers|Cached|SwapTotal|SwapFree):' /proc/meminfo 2>/dev/null
echo @disk; df -kP / 2>/dev/null | tail -n 1
echo @end
`;
function parseMetrics(out) {
  const s = sections(out);
  if (!s.end) throw new Error('Réponse incomplète du serveur');
  if (!s.stat || s.stat.length < 2) return { linux: false, os: (s.os || []).join(' · ') || 'Système inconnu' };
  const cpu = l => l.trim().split(/\s+/).slice(1, 9).map(Number);
  const [a, b] = [cpu(s.stat[0]), cpu(s.stat[1])];
  const tot = x => x.reduce((p, v) => p + (v || 0), 0), idle = x => (x[3] || 0) + (x[4] || 0);
  const dt = tot(b) - tot(a);
  const mem = Object.fromEntries((s.mem || []).map(l => { const [k, v] = l.split(':'); return [k, Number.parseInt(v, 10) * 1024]; }));
  const avail = mem.MemAvailable ?? (mem.MemFree || 0) + (mem.Buffers || 0) + (mem.Cached || 0);
  const df = (s.disk?.[0] || '').trim().split(/\s+/);
  const load = (s.load?.[0] || '').split(/\s+/).slice(0, 3).map(Number);
  return {
    linux: true,
    os: s.os?.[0] || 'Linux', kernel: s.os?.[1] || '',
    uptime: Math.round(Number.parseFloat(s.up?.[0]) || 0),
    cpus: Number.parseInt(s.cpus?.[0], 10) || 1,
    cpu: dt > 0 ? Math.max(0, Math.min(1, 1 - (idle(b) - idle(a)) / dt)) : 0,
    load: load.every(Number.isFinite) ? load : null,
    mem: mem.MemTotal ? { total: mem.MemTotal, used: Math.max(0, mem.MemTotal - avail) } : null,
    swap: mem.SwapTotal ? { total: mem.SwapTotal, used: Math.max(0, mem.SwapTotal - (mem.SwapFree || 0)) } : null,
    disk: df.length >= 6 && Number(df[1]) ? { total: Number(df[1]) * 1024, used: Number(df[2]) * 1024, mount: df[5] } : null,
  };
}
async function metrics(sid, host) {
  return parseMetrics(await run(await sshFor(sid, host), METRICS));
}

/* ---------- Sécurité ---------- */
// Lignes utiles des journaux des dernières 24 h : authentifications SSH, sudo, su, comptes créés, paquets bloqués.
// Journal systemd si l'utilisateur peut le lire (root, groupes adm / systemd-journal / wheel), sinon fichiers lisibles.
const SECURITY = `
echo "@now $(date +%s) $(date +%z)"
echo "@who $(id -un 2>/dev/null) $(id -u 2>/dev/null) $(id -nG 2>/dev/null)"
CAN=0; [ "$(id -u)" = 0 ] && CAN=1
id -nG 2>/dev/null | grep -qwE 'adm|systemd-journal|wheel' && CAN=1
P='Failed (password|publickey|none|keyboard-interactive)|Invalid user|Accepted (password|publickey|keyboard-interactive)|incorrect password attempt|authentication failure|FAILED SU|new user:|Did not receive identification|banner exchange'
F='SRC=.* DPT='
if command -v journalctl >/dev/null 2>&1 && [ $CAN = 1 ]; then
  echo @jauth; journalctl -q --no-pager -o short-unix --since -24h _UID=0 -t sshd -t sshd-session -t sudo -t su -t useradd 2>/dev/null | grep -E "$P" | tail -n 20000
  echo @jfw; journalctl -q --no-pager -o short-unix --since -24h -k 2>/dev/null | grep -E "$F" | tail -n 20000
fi
for f in /var/log/auth.log /var/log/secure; do
  [ -r "$f" ] && { echo "@fauth $f"; tail -n 80000 "$f" | grep -E "$P" | tail -n 20000; break; }
done
for f in /var/log/ufw.log /var/log/kern.log /var/log/firewall /var/log/messages; do
  [ -r "$f" ] && { echo "@ffw $f"; tail -n 80000 "$f" | grep -E "$F" | tail -n 20000; break; }
done
[ -e /var/log/auth.log ] || [ -e /var/log/secure ] && echo "@files present"
echo @f2b
if command -v fail2ban-client >/dev/null 2>&1; then echo installed; fail2ban-client status sshd 2>/dev/null; fi
echo @ports
( ss -Hltn 2>/dev/null || netstat -ltn 2>/dev/null | tail -n +3 ) | awk '{print $4}'
echo @end
`;

const PRIVATE = new net.BlockList();
for (const [a, p] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8], ['169.254.0.0', 16], ['100.64.0.0', 10]])
  PRIVATE.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['fc00::', 7], ['fe80::', 10], ['::1', 128]]) PRIVATE.addSubnet(a, p, 'ipv6');
const cleanIp = ip => String(ip || '').replace(/^\[|\]$/g, '').replace(/^::ffff:/, '');
function isPublic(ip) {
  const v = net.isIP(ip);
  return v ? !PRIVATE.check(ip, v === 4 ? 'ipv4' : 'ipv6') : false;
}
// Services qu'il vaut mieux ne jamais exposer à tout le réseau.
const RISKY = { 23: 'Telnet', 2375: 'API Docker sans chiffrement', 6379: 'Redis', 27017: 'MongoDB', 11211: 'Memcached',
  9200: 'Elasticsearch', 5900: 'VNC', 3389: 'Bureau à distance (RDP)', 5984: 'CouchDB', 21: 'FTP' };
const NAMES = { 22: 'SSH', 53: 'DNS', 80: 'HTTP', 443: 'HTTPS', 139: 'NetBIOS', 445: 'SMB (partage Windows)', 111: 'rpcbind',
  2049: 'NFS', 25: 'SMTP', 587: 'SMTP', 993: 'IMAP', 3306: 'MySQL / MariaDB', 5432: 'PostgreSQL', 8080: 'HTTP', 8443: 'HTTPS',
  3000: 'Web', 9000: 'Web', 1883: 'MQTT', 8123: 'Home Assistant', 32400: 'Plex', 51820: 'WireGuard', 631: 'Impression (CUPS)', ...RISKY };

const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
// Horodatage d'une ligne : journal (secondes Unix), syslog ISO, ou syslog classique (« Dec 12 10:00:00 », heure du serveur).
function lineTime(line, now, tz) {
  let m = /^(\d{9,11})(?:\.\d+)?\s/.exec(line);
  if (m) return Number(m[1]) * 1000;
  m = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?)\s/.exec(line);
  if (m) { const t = Date.parse(m[1]); return Number.isFinite(t) ? t : null; }
  m = /^([A-Z][a-z]{2})\s+(\d{1,2})\s(\d\d):(\d\d):(\d\d)\s/.exec(line);
  if (m && m[1] in MONTHS) {
    const off = /^([+-])(\d\d)(\d\d)$/.exec(tz || '+0000'), offMs = off ? (off[1] === '-' ? -1 : 1) * (off[2] * 60 + Number(off[3])) * 60e3 : 0;
    const year = new Date(now + offMs).getUTCFullYear();
    let t = Date.UTC(year, MONTHS[m[1]], Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])) - offMs;
    if (t > now + 86400e3) t = Date.UTC(year - 1, MONTHS[m[1]], Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])) - offMs;
    return t;
  }
  return null;
}

function analyse(out, user) {
  const s = sections(out);
  if (!s.end) throw new Error('Réponse incomplète du serveur');
  const [nowS, tz] = (s.now?.[0] || '').replace(/^@/, '').split(' ');
  const now = Number(nowS) * 1000 || Date.now(), since = now - 86400e3;
  const who = (s.who?.[0] || '').replace(/^@/, '').split(' ');
  const auth = s.jauth?.length ? s.jauth : s.fauth?.slice(1) || [];
  const fw = s.jfw?.length ? s.jfw : s.ffw?.slice(1) || [];
  const source = s.jauth?.length || s.jfw ? 'journal' : s.fauth ? s.fauth[0].slice(1) : null;
  const readable = !!(s.jauth || s.jfw || s.fauth);

  const ips = new Map();                          // ip → { f, i, fi, probes, users:Set }
  const ipOf = ip => { ip = cleanIp(ip); if (!ips.has(ip)) ips.set(ip, { f: 0, i: 0, fi: 0, probes: 0, users: new Set() }); return ips.get(ip); };
  const hourly = Array(24).fill(0);
  const accepted = new Map(), created = [];
  let sudoFail = 0, suFail = 0, probes = 0;
  const hourOf = t => Math.min(23, Math.max(0, 23 - Math.floor((now - t) / 3600e3)));
  for (const line of auth) {
    const t = lineTime(line, now, tz);
    if (t != null && (t < since || t > now + 300e3)) continue;
    let m;
    if ((m = /Failed (?:password|publickey|none|keyboard-interactive(?:\/pam)?) for (invalid user )?(\S*) from (\S+)/.exec(line))) {
      const x = ipOf(m[3]); x.f++; if (m[1]) x.fi++; x.users.add(m[2]);
      if (!m[1]) hourly[hourOf(t ?? now)]++;          // « for invalid user » : déjà compté par sa ligne « Invalid user »
    } else if ((m = /Invalid user (\S*) from (\S+)/.exec(line))) {
      const x = ipOf(m[2]); x.i++; x.users.add(m[1]);
      hourly[hourOf(t ?? now)]++;
    } else if ((m = /Accepted (\S+) for (\S+) from (\S+)/.exec(line))) {
      const ip = cleanIp(m[3]), k = ip + ' ' + m[2];
      const a = accepted.get(k) || { ip, user: m[2], method: m[1], n: 0, last: 0, public: isPublic(ip) };
      a.n++; a.last = Math.max(a.last, t || 0); accepted.set(k, a);
    } else if (/sudo/.test(line) && /incorrect password attempt|pam_unix\(sudo:auth\): authentication failure/.test(line)) {
      sudoFail++;
    } else if (/FAILED SU|pam_unix\(su(?:-l)?:auth\): authentication failure/.test(line)) {
      suFail++;
    } else if ((m = /new user: name=([^,\s]+)/.exec(line))) {
      created.push({ name: m[1], at: t });
    } else if ((m = /(?:Did not receive identification string from|banner exchange: Connection from) (\S+)/.exec(line))) {
      ipOf(m[1]).probes++; probes++;
    }
  }
  // Une tentative = un « Failed » ou un « Invalid user » (les deux lignes décrivent souvent la même tentative).
  const attackers = [...ips].map(([ip, x]) => ({ ip, n: x.f + x.i - Math.min(x.fi, x.i), probes: x.probes, users: [...x.users].filter(Boolean).slice(0, 6), public: isPublic(ip) }))
    .filter(a => a.n > 0 || a.probes > 0).sort((a, b) => b.n - a.n || b.probes - a.probes);
  const failed = attackers.reduce((p, a) => p + a.n, 0);

  // Pare-feu : paquets journalisés (bloqués), et balayages de ports (une même source, beaucoup de ports différents).
  const src = new Map();
  let blockedPkts = 0;
  for (const line of fw) {
    const t = lineTime(line, now, tz);
    if (t != null && (t < since || t > now + 300e3)) continue;
    // Deux recherches simples plutôt qu'un motif « SRC=… .*? DPT=… », dont la durée explose sur une ligne piégée (M2).
    const m = /\bSRC=(\S+)/.exec(line), d = m && /\bDPT=(\d+)/.exec(line.slice(m.index));
    if (!d) continue;
    blockedPkts++;
    const ip = cleanIp(m[1]);
    if (!src.has(ip)) src.set(ip, { ports: new Set(), n: 0 });
    const x = src.get(ip); x.n++; x.ports.add(Number(d[1]));
  }
  const scans = [...src].map(([ip, x]) => ({ ip, ports: x.ports.size, n: x.n, public: isPublic(ip) }))
    .filter(x => x.ports >= 8).sort((a, b) => b.ports - a.ports);

  // fail2ban
  const f2bLines = s.f2b || [];
  const f2b = { installed: f2bLines[0] === 'installed', readable: f2bLines.some(l => /Currently banned/.test(l)) };
  for (const l of f2bLines) {
    let m;
    if ((m = /Currently banned:\s*(\d+)/.exec(l))) f2b.banned = Number(m[1]);
    if ((m = /Total banned:\s*(\d+)/.exec(l))) f2b.total = Number(m[1]);
    if ((m = /Currently failed:\s*(\d+)/.exec(l))) f2b.failing = Number(m[1]);
  }

  // Ports en écoute (TCP) : exposés si l'adresse n'est pas la boucle locale.
  const ports = new Map();
  for (const l of s.ports || []) {
    const m = /^(.*)[:.](\d+)$/.exec(l.trim());
    if (!m) continue;
    const addr = m[1].replace(/%\S+$/, ''), port = Number(m[2]);
    const local = /^(127\.|\[?::1\]?$|localhost)/.test(addr);
    const p = ports.get(port) || { port, name: NAMES[port] || '', exposed: false, risky: !!RISKY[port] };
    if (!local) p.exposed = true;
    ports.set(port, p);
  }
  const portList = [...ports.values()].sort((a, b) => a.port - b.port);

  // Constats, du plus grave au plus anodin. Chacun a une clé stable (le texte change d'une analyse à l'autre) et un type,
  // qui dit quand un constat marqué « Résolu » doit revenir (voir withAcks) :
  //   event  : un évènement daté (connexion suspecte, compte créé) → revient s'il se reproduit après « Résolu »
  //   window : un volume sur 24 h (tentatives, sudo) → revient s'il double, ou s'il dure encore 24 h après
  //   state  : une situation (port sensible ouvert) → reste masquée tant qu'elle ne change pas
  const findings = [];
  const add = (level, text, key, kind, extra = {}) => findings.push({ level, text, ...(key && { key, kind }), ...extra });
  const brute = attackers.filter(a => a.n >= 10);
  for (const a of accepted.values()) {
    const x = attackers.find(b => b.ip === a.ip);
    if (x && x.n >= 5) add('alert', `Connexion réussie de ${a.user} depuis ${a.ip} après ${x.n} échecs : vérifiez qu’il s’agit bien de vous.`, `login:${a.user}@${a.ip}`, 'event', { last: a.last || now });
  }
  if (failed >= 200 && !f2b.installed) add('alert', `${failed} tentatives de connexion SSH refusées en 24 h, sans fail2ban pour bloquer les adresses.`, 'ssh-failed', 'window', { n: failed });
  else if (failed >= 20) add('warn', `${failed} tentatives de connexion SSH refusées en 24 h${brute.length ? `, dont ${brute.length} adresse${brute.length > 1 ? 's' : ''} en force brute` : ''}.`, 'ssh-failed', 'window', { n: failed });
  for (const a of accepted.values())
    if (a.public && a.user === 'root') add('warn', `Connexion de root depuis Internet (${a.ip}).`, `root:${a.ip}`, 'event', { last: a.last || now });
  const pubLogins = [...accepted.values()].filter(a => a.public && a.user !== 'root');
  if (pubLogins.length) add('info', `Connexions réussies depuis Internet : ${pubLogins.map(a => `${a.user} (${a.ip})`).slice(0, 3).join(', ')}.`);
  if (scans.length) add('warn', `Balayage de ports détecté : ${scans.slice(0, 3).map(x => `${x.ip} (${x.ports} ports)`).join(', ')}.`, 'scan', 'window', { n: scans.length });
  if (sudoFail >= 3) add('warn', `${sudoFail} échecs de mot de passe sudo en 24 h.`, 'sudo', 'window', { n: sudoFail });
  if (suFail >= 3) add('warn', `${suFail} échecs de « su » en 24 h.`, 'su', 'window', { n: suFail });
  for (const c of created) add('warn', `Compte créé : ${c.name}.`, `user:${c.name}`, 'event', { last: c.at || now });
  for (const p of portList) if (p.exposed && p.risky) add('warn', `${RISKY[p.port]} (port ${p.port}) écoute sur toutes les interfaces.`, `port:${p.port}`, 'state');
  if (probes >= 20) add('info', `${probes} connexions SSH interrompues avant authentification (robots qui sondent le port).`);
  if (f2b.installed && f2b.banned) add('info', `fail2ban bloque actuellement ${f2b.banned} adresse${f2b.banned > 1 ? 's' : ''}.`);

  const level = levelOf(findings, readable);
  return {
    at: Date.now(), level, findings,
    readable, source, user: who[0] || user, files: !!s.files,
    ssh: { failed, attackers: attackers.slice(0, 8), ips: attackers.length, hourly, accepted: [...accepted.values()].sort((a, b) => b.last - a.last).slice(0, 8), probes },
    sudoFail, suFail, created,
    fw: { blocked: blockedPkts, sources: src.size, scans: scans.slice(0, 6) },
    f2b, ports: portList,
  };
}

const levelOf = (findings, readable) => findings.some(f => f.level === 'alert') ? 'alert' : findings.some(f => f.level === 'warn') ? 'warn' : readable ? 'ok' : 'unknown';

/* Constats marqués « Résolu » (acks : clé → { at, level, n }). Renvoie l'analyse avec ces constats marqués resolved, le niveau
   recalculé sans eux, et les marques encore utiles (les autres sont oubliées). Un constat masqué revient s'il s'aggrave
   (passe en alerte), s'il se reproduit (event), s'il double ou dure plus de 24 h après (window). */
const RANK = { info: 0, warn: 1, alert: 2 }, DAY = 86400e3;
function withAcks(data, acks = {}, now = Date.now()) {
  const keep = {};
  const findings = data.findings.map(f => {
    const a = f.key && acks[f.key];
    if (!a) return f;
    const worse = RANK[f.level] > RANK[a.level];
    const back = worse
      || (f.kind === 'event' && (f.last || 0) > a.at)
      || (f.kind === 'window' && (now - a.at >= DAY || (f.n || 0) >= 2 * Math.max(1, a.n || 0)));
    if (back) return { ...f, back: true };
    keep[f.key] = a;
    return { ...f, resolved: a.at };
  });
  return { data: { ...data, findings, level: levelOf(findings.filter(f => !f.resolved), data.readable), rawLevel: data.level }, keep };
}

/* ---------- Mises à jour en attente ---------- */
/* Lecture seule : la liste que le système tient déjà (apt update / dnf makecache / apk update, lancés par lui ou par vous)
   est seulement lue, jamais rafraîchie : CometSSH n'installe rien et ne contacte aucun dépôt. apt-get -s simule sans rien
   toucher (sans verrou, sans root). La date de la liste est donnée, pour juger si le décompte est à jour.
   Lancé au plus une fois par heure et par serveur (UPD_FRESH), « Analyser » excepté. */
const UPDATES = `
T=; command -v timeout >/dev/null 2>&1 && T="timeout 25"
echo @upd
if command -v apt-get >/dev/null 2>&1; then
  echo "mgr apt"
  f=$(ls -t /var/lib/apt/lists/*_Packages* 2>/dev/null | head -n 1); [ -n "$f" ] && echo "age $(date -r "$f" +%s 2>/dev/null)"
  $T apt-get -s -o Debug::NoLocking=1 dist-upgrade 2>/dev/null | grep '^Inst ' | head -n 20000 | sed 's/^/pkg /'
elif command -v dnf >/dev/null 2>&1; then
  echo "mgr dnf"
  f=$(ls -t /var/cache/dnf/*/repodata/repomd.xml /var/cache/libdnf5/*/repodata/repomd.xml 2>/dev/null | head -n 1); [ -n "$f" ] && echo "age $(date -r "$f" +%s 2>/dev/null)"
  $T dnf -q -C check-update 2>/dev/null | awk '/^Obsoleting/{exit} NF==3 && $1 ~ /\\./ {print "pkg " $1}' | head -n 20000
  $T dnf -q -C updateinfo list --security --available 2>/dev/null | awk 'NF>=3 {print "sec " $NF}' | head -n 20000
elif command -v apk >/dev/null 2>&1; then
  echo "mgr apk"
  f=$(ls -t /var/cache/apk/APKINDEX* /etc/apk/cache/APKINDEX* 2>/dev/null | head -n 1); [ -n "$f" ] && echo "age $(date -r "$f" +%s 2>/dev/null)"
  $T apk -u list --no-network 2>/dev/null | head -n 20000 | sed 's/^/pkg /'
fi
[ -f /var/run/reboot-required ] && { echo reboot; head -n 20 /var/run/reboot-required.pkgs 2>/dev/null | sed 's/^/rpkg /'; }
if command -v needs-restarting >/dev/null 2>&1; then $T needs-restarting -r >/dev/null 2>&1; [ $? = 1 ] && echo reboot; fi
K=$(uname -r 2>/dev/null); [ -n "$K" ] && [ -n "$(ls /lib/modules 2>/dev/null)" ] && [ ! -d "/lib/modules/$K" ] && echo "reboot kernel"
echo @end
`;
const PKG_SHOWN = 50, NAME_MAX = 100;
function parseUpdates(out) {
  const l = sections(out).upd;
  if (!l) return null;
  let manager = null, listAt = null, reboot = false;
  const pkgs = [], sec = new Set(), rebootPkgs = [];
  for (const line of l) {
    let m;
    if ((m = /^mgr (apt|dnf|apk)$/.exec(line))) manager = m[1];
    else if ((m = /^age (\d{9,11})$/.exec(line))) listAt = Number(m[1]) * 1000;
    else if (line === 'reboot' || line === 'reboot kernel') reboot = true;
    else if ((m = /^rpkg (\S+)/.exec(line))) { if (rebootPkgs.length < 20) rebootPkgs.push(m[1].slice(0, NAME_MAX)); }
    else if ((m = /^sec (\S+)/.exec(line))) sec.add(m[1]);
    else if (line.startsWith('pkg ')) {
      const p = line.slice(4);
      if (manager === 'apt') {
        // « Inst nom [ancienne] (nouvelle origine [arch]) » ; sans [ancienne], c'est un nouveau paquet : pas une mise à jour.
        if (!(m = /^Inst (\S+) \[[^\]]*\] \((.*)$/.exec(p))) continue;
        pkgs.push({ name: m[1], security: /-security\b|Debian-Security|\bsecurity\./i.test(m[2]) });
      } else if (manager === 'dnf') {
        pkgs.push({ name: p.split(/\s/)[0].replace(/\.[^.]+$/, ''), security: false });
      } else if (manager === 'apk') {
        pkgs.push({ name: p.split(/\s/)[0], security: false });
      }
    }
  }
  if (!manager) return null;
  if (manager === 'dnf') for (const p of pkgs) p.security = [...sec].some(x => x.startsWith(p.name + '-'));
  const security = manager === 'apk' ? null : pkgs.filter(p => p.security).length;   // Alpine ne classe pas ses mises à jour
  const shown = [...pkgs.filter(p => p.security), ...pkgs.filter(p => !p.security)].slice(0, PKG_SHOWN).map(p => ({ name: p.name.slice(0, NAME_MAX), security: p.security }));
  return { manager, total: pkgs.length, security, packages: shown, reboot, rebootPkgs, listAt };
}
const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;
// Ajoute les mises à jour à une analyse de sécurité : constats et niveau recalculé.
function addUpdates(data, u) {
  data.updates = u || null;
  if (!u) return data;
  if (u.security > 0) data.findings.push({ level: 'warn', text: `${plural(u.security, 'mise à jour de sécurité', 'mises à jour de sécurité')} en attente${u.total > u.security ? ` (sur ${u.total})` : ''}.`, key: 'updates:' + u.manager, kind: 'window', n: u.security });
  else if (u.total > 0) data.findings.push({ level: 'info', text: `${plural(u.total, 'mise à jour', 'mises à jour')} en attente${u.security === 0 ? ', aucune de sécurité' : ''}.` });
  if (u.reboot) data.findings.push({ level: 'warn', text: `Redémarrage nécessaire pour terminer des mises à jour${u.rebootPkgs.length ? ` (${u.rebootPkgs.slice(0, 3).join(', ')}${u.rebootPkgs.length > 3 ? '…' : ''})` : ''}.`, key: 'reboot:' + u.manager, kind: 'state' });
  const days = u.listAt ? Math.floor((Date.now() - u.listAt) / 86400e3) : 0;
  if (days > 7) data.findings.push({ level: 'info', text: `La liste des mises à jour de ce serveur date de ${days} jours : le décompte peut être incomplet.` });
  data.level = levelOf(data.findings, data.readable);
  return data;
}
const updCache = new Map();                       // hostId → { at, data }
const UPD_FRESH = 3600e3;
async function updatesFor(ssh, host, force) {
  const c = updCache.get(host.id);
  if (c && !force && Date.now() - c.at < UPD_FRESH) return c.data;
  let data;
  try { data = parseUpdates(await run(ssh, UPDATES, 40000)); } catch { data = c?.data ?? null; }
  updCache.set(host.id, { at: Date.now(), data });
  return data;
}
const cache = new Map();                          // hostId → { at, data }
const FRESH = 3 * 60e3;
async function security(sid, host, force) {
  const c = cache.get(host.id);
  if (c && !force && Date.now() - c.at < FRESH) return c.data;
  const ssh = await sshFor(sid, host);
  const data = addUpdates(analyse(await run(ssh, SECURITY, 30000), host.username), await updatesFor(ssh, host, force));
  cache.set(host.id, { at: Date.now(), data });
  return data;
}
onHostChange(hostId => { cache.delete(hostId); updCache.delete(hostId); });
const lastSecurity = hostId => cache.get(hostId)?.data || null;   // dernière analyse, pour « Résolu »

// Surveillance en tâche de fond (src/monitor.js) : métriques et analyse sur une connexion qu'elle a ouverte elle-même.
async function inspect(ssh, host) {
  const m = parseMetrics(await run(ssh, METRICS));
  const sec = addUpdates(analyse(await run(ssh, SECURITY, 30000), host.username), await updatesFor(ssh, host));
  cache.set(host.id, { at: Date.now(), data: sec });   // le tableau de bord en profite
  return { metrics: m, security: sec };
}

module.exports = { inspect, metrics, security, lastSecurity, withAcks, parseMetrics, analyse, isPublic, parseUpdates, addUpdates, UPDATES };
