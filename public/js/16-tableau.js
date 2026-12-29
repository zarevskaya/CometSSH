/* ---------- Tableau de bord ----------
   Synthèse, métriques en direct de chaque serveur (CPU, RAM, disque, lus par SSH toutes les 5 s tant que la fenêtre
   est ouverte), sécurité de CometSSH (journal) et de chaque serveur (journaux système, pare-feu, ports en écoute). */
const dash = {
  timer: 0, open: false, seq: 0,
  data: null,                                   // /api/stats
  m: new Map(),                                 // hostId → { data, error, at, busy, next }
  sec: new Map(),                               // hostId → { data, error, busy }
  hist: new Map(),                              // hostId → [cpu…] (36 points = 3 min), gardé en sessionStorage
};
const DASH_HIST_KEY = 'bastion.hist', DASH_PAGE_KEY = 'bastion.page';
try {
  const savedHist = JSON.parse(sessionStorage.getItem(DASH_HIST_KEY) || '{}');
  for (const [k, v] of Object.entries(savedHist)) if (Array.isArray(v)) dash.hist.set(k, v.slice(-36));
} catch {}
function saveDashHist() {
  try { sessionStorage.setItem(DASH_HIST_KEY, JSON.stringify(Object.fromEntries(dash.hist))); } catch {}
}
let dashUnloading = false;
addEventListener('pagehide', () => { dashUnloading = true; });
const ST_EVERY = 5000, ST_RETRY = 30000, ST_POINTS = 36;

/* Formats */
const nf = new Intl.NumberFormat('fr');
const pct = v => Math.round(v * 100) + ' %';
function bytes(n) {
  const u = ['o', 'Ko', 'Mo', 'Go', 'To']; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1).replace('.', ',')) + ' ' + u[i];
}
function duration(s) {
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return d ? `${d} j ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}
const level = r => r < .7 ? '' : r < .9 ? 'warn' : 'bad';

/* Infobulle partagée : valeur en premier, libellé ensuite */
function tipFor(target, value, label) {
  const tip = $('#stTip');
  const showTip = () => {
    tip.replaceChildren(el('strong', { textContent: value }), el('span', { textContent: label }));
    tip.hidden = false;
    const r = target.getBoundingClientRect(), d = $('#statsDialog').getBoundingClientRect();
    const rawLeft = r.left + r.width / 2 - d.left;
    const half = Math.max(40, tip.offsetWidth / 2);
    tip.style.left = Math.max(half + 8, Math.min(d.width - half - 8, rawLeft)) + 'px';
    tip.style.top = (r.top - d.top) + 'px';
  };
  const hide = () => { tip.hidden = true; };
  target.addEventListener('pointerenter', showTip); target.addEventListener('pointerleave', hide);
  target.addEventListener('focus', showTip); target.addEventListener('blur', hide);
}

/* Colonnes (une série) : barres ≤ 24 px, coins arrondis en haut, la plus haute étiquetée, infobulle par barre,
   et un tableau équivalent repliable. */
function columns(points, { cls = '', unit = '', axis } = {}) {
  const max = Math.max(1, ...points.map(p => p.v)), top = points.reduce((a, p, i) => p.v > points[a].v ? i : a, 0);
  const plot = el('div', { className: 'st-cols ' + cls, role: 'img', ariaLabel: points.map(p => `${p.label} : ${p.v}${unit}`).join(', ') },
    ...points.map((p, i) => {
      const bar = el('span', { className: 'st-col' + (p.v ? '' : ' zero'), tabIndex: 0, style: `--h:${p.v ? Math.max(4, p.v / max * 100) : 0}%` },
        el('i'),
        i === top && p.v ? el('b', { textContent: nf.format(p.v) }) : null);
      tipFor(bar, nf.format(p.v) + unit, p.label);
      return bar;
    }));
  return el('div', { className: 'st-colbox' }, plot,
    axis ? el('div', { className: 'st-axis' }, ...axis.map(t => el('span', { textContent: t }))) : null);
}
const twinsOpen = new Set();
function tableTwin(caption, head, rows) {
  const d = el('details', { className: 'st-twin', open: twinsOpen.has(caption), ontoggle: () => twinsOpen[d.open ? 'add' : 'delete'](caption) },
    el('summary', { textContent: 'Voir en tableau' }),
    el('table', {}, el('caption', { textContent: caption }),
      el('thead', {}, el('tr', {}, ...head.map(h => el('th', { textContent: h })))),
      el('tbody', {}, ...rows.map(r => el('tr', {}, ...r.map(c => el('td', { textContent: c })))))));
  return d;
}

// Dernière position du pointeur : après une actualisation, le réticule de la courbe survolée reste affiché.
const dashPointer = { x: -1, y: -1, inside(e) { const r = e.getBoundingClientRect(); return this.x >= r.left && this.x <= r.right && this.y >= r.top && this.y <= r.bottom; } };
addEventListener('pointermove', e => { dashPointer.x = e.clientX; dashPointer.y = e.clientY; }, { passive: true });

/* Courbe CPU : ligne 2 px, voile à 10 %, point final cerclé, réticule + infobulle au survol */
function spark(values) {
  const W = 240, H = 56, n = ST_POINTS;
  const box = el('div', { className: 'st-spark' });
  if (values.length < 2) { box.append(el('span', { className: 'st-wait', textContent: 'Mesure en cours…' })); return box; }
  const x = i => (n - values.length + i) / (n - 1) * W, y = v => H - 3 - v * (H - 6);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <line class="g" x1="0" x2="${W}" y1="${y(.5)}" y2="${y(.5)}" vector-effect="non-scaling-stroke"/>
    <path class="a" d="M${pts[0].split(',')[0]},${H} L${pts.join(' L')} L${x(values.length - 1).toFixed(1)},${H} Z"/>
    <path class="l" d="M${pts.join(' L')}" vector-effect="non-scaling-stroke"/></svg>`;
  const last = values.at(-1);
  box.append(el('span', { className: 'st-dot', style: `left:${x(values.length - 1) / W * 100}%;top:${y(last) / H * 100}%` }),
    el('span', { className: 'st-50', textContent: '50 %' }));
  const cross = el('span', { className: 'st-cross', hidden: true }), tip = el('span', { className: 'st-ctip', hidden: true });
  box.append(cross, tip);
  box.onpointermove = e => {
    const r = box.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width * (n - 1);
    const i = Math.max(0, Math.min(values.length - 1, Math.round(fx - (n - values.length))));
    const left = x(i) / W * 100;
    cross.hidden = tip.hidden = false;
    cross.style.left = left + '%';
    tip.style.left = left + '%';
    tip.style.translate = left < 18 ? '0 0' : left > 82 ? '-100% 0' : '-50% 0';
    const agoSec = (values.length - 1 - i) * ST_EVERY / 1000;
    tip.replaceChildren(el('strong', { textContent: pct(values[i]) }), el('span', { textContent: agoSec ? `il y a ${agoSec} s` : 'maintenant' }));
  };
  box.onpointerleave = () => { cross.hidden = tip.hidden = true; };
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', `Processeur sur les 3 dernières minutes : de ${pct(Math.min(...values))} à ${pct(Math.max(...values))}, ${pct(last)} maintenant`);
  return box;
}

function stMeter(name, used, total, extra = '') {
  const r = total ? used / total : 0;
  const row = el('div', { className: 'st-meter ' + level(r) },
    el('span', { className: 'st-mn', textContent: name }),
    el('span', { className: 'st-track' }, el('i', { style: `width:${Math.min(100, r * 100)}%` })),
    el('span', { className: 'st-mv' }, el('b', { textContent: pct(r) }), el('small', { textContent: `${bytes(used)} / ${bytes(total)}${extra}` })));
  row.title = `${name} : ${bytes(used)} utilisés sur ${bytes(total)}${r >= .9 ? ' · presque plein' : r >= .7 ? ' · élevé' : ''}`;
  return row;
}

/* ---------- Ouverture, actualisation ---------- */
async function openStats() {
  closeDrawer();
  const d = $('#statsDialog');
  openPage(d);
  dash.open = true;
  dash.els = null;
  try { sessionStorage.setItem(DASH_PAGE_KEY, 'stats'); } catch {}
  d.addEventListener('close', () => {
    dash.open = false; clearTimeout(dash.timer); $('#stTip').hidden = true;
    if (!dashUnloading) { try { sessionStorage.removeItem(DASH_PAGE_KEY); } catch {} }
  }, { once: true });
  paintStats();
  await refreshStats(true);
}
$('#stScan').onclick = () => scanAll(true);

document.addEventListener('visibilitychange', () => { if (!document.hidden && dash.waiting) { dash.waiting = false; refreshStats(); } });
async function refreshStats(first) {
  if (!dash.open) return;
  dash.waiting = false;
  const seq = ++dash.seq;
  clearTimeout(dash.timer);
  try { dash.data = await api('/api/stats?passive=1'); } catch (err) { dash.data = dash.data || { error: err.message }; }
  // Métriques : 4 serveurs à la fois ; un serveur injoignable n'est réessayé que toutes les 30 s.
  const now = Date.now(), due = hosts.filter(h => !isRdpHost(h) && !dash.m.get(h.id)?.busy && (dash.m.get(h.id)?.next || 0) <= now);
  await pool(due, 4, async h => {
    const cur = dash.m.get(h.id) || {};
    dash.m.set(h.id, { ...cur, busy: true });
    try {
      const data = await api(`/api/stats/host/${h.id}?passive=1`);
      const hist = dash.hist.get(h.id) || [];
      if (data.linux) { hist.push(data.cpu); if (hist.length > ST_POINTS) hist.shift(); dash.hist.set(h.id, hist); saveDashHist(); }
      dash.m.set(h.id, { data, at: Date.now(), next: Date.now() + ST_EVERY - 500 });
    } catch (err) {
      dash.m.set(h.id, { ...cur, data: null, error: friendly(err.message), at: Date.now(), next: Date.now() + ST_RETRY });
    }
    if (dash.open && seq === dash.seq) paintStats();
  });
  if (!dash.open || seq !== dash.seq) return;
  paintStats();
  if (first) scanAll(false);
  dash.timer = setTimeout(() => { if (document.hidden) dash.waiting = true; else refreshStats(); }, ST_EVERY);
}
async function scanAll(force) {
  const btn = $('#stScan');
  busy(btn, true);
  await pool(hosts.filter(h => !isRdpHost(h) && !dash.m.get(h.id)?.error), 2, h => scanHost(h, force));
  busy(btn, false);
}
async function scanHost(h, force) {
  const cur = dash.sec.get(h.id) || {};
  if (cur.busy) return;
  dash.sec.set(h.id, { ...cur, busy: true });
  if (dash.open) paintStats();
  try { dash.sec.set(h.id, { data: await api(`/api/stats/host/${h.id}/security?${force ? 'force=1' : 'passive=1'}`) }); }
  catch (err) { dash.sec.set(h.id, { ...cur, busy: false, error: friendly(err.message) }); }
  markAlert();
  if (dash.open) paintStats();
}
async function pool(items, n, fn) {
  const q = [...items];
  await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()); }));
}
function friendly(msg) {
  if (/ECONNREFUSED/.test(msg)) return 'Connexion refusée : le service SSH ne répond pas sur ce port.';
  if (/ETIMEDOUT|Délai|Timed out/i.test(msg)) return 'Pas de réponse : serveur éteint ou injoignable.';
  if (/EHOSTUNREACH|ENETUNREACH/.test(msg)) return 'Serveur injoignable depuis CometSSH.';
  if (/authentication/i.test(msg)) return 'Authentification refusée : vérifiez les identifiants avec « Modifier ».';
  return msg;
}
// Pastille sur « Tableau de bord » quand un serveur est en alerte.
function markAlert() {
  const n = [...dash.sec.values()].filter(s => s.data?.level === 'alert').length;
  const b = $('#statsAlert');
  b.hidden = !n; b.textContent = n || '';
  b.title = n ? `${n} serveur${n > 1 ? 's' : ''} en alerte` : '';
}

/* ---------- Rendu ---------- */
const SEC_LEVEL = {
  ok: ['check', 'RAS', 'Rien d’anormal dans les journaux des dernières 24 h'],
  warn: ['alert', 'À surveiller', 'Des comportements inhabituels ont été repérés'],
  alert: ['alert', 'Alerte', 'Un évènement demande votre attention'],
  unknown: ['info', 'Journaux illisibles', 'L’utilisateur SSH ne peut pas lire les journaux système'],
};
function paintStats() {
  const body = $('#stBody'), keep = body.scrollTop;
  const sshList = hosts.filter(h => !isRdpHost(h));
  const sorted = [...sshList].sort((a, b) => byGroup(a, b));
  const ms = sorted.map(h => dash.m.get(h.id) || {});
  const online = ms.filter(m => m.data).length, down = ms.filter(m => m.error).length;
  const ev = dash.data?.events || [], day = 86400e3, now = Date.now();
  const refused24 = ev.filter(e => e.kind === 'refused' && now - Date.parse(e.at) < day).length;
  const sshFails = [...dash.sec.values()].reduce((p, s) => p + (s.data?.ssh.failed || 0), 0);
  const alerts = [...dash.sec.values()].filter(s => s.data && (s.data.level === 'alert' || s.data.level === 'warn')).length;
  const px = dash.data?.proxy?.level || 'ok';
  const worst = [...dash.sec.values()].some(s => s.data?.level === 'alert') || px === 'bad' ? 'bad' : alerts || px === 'warn' ? 'warn' : 'ok';

  $('#stSub').textContent = dash.data?.error ? dash.data.error
    : `Actualisé toutes les 5 secondes · ${online} serveur${online > 1 ? 's' : ''} en ligne${down ? ` · ${down} injoignable${down > 1 ? 's' : ''}` : ''}`;

  const tile = (ico, label, value, subText, cls = '') => el('div', { className: 'st-tile ' + cls },
    el('span', { className: 'st-tl' }, icon(ico), label), el('strong', { textContent: value }), el('small', { textContent: subText }));
  const keys = sshList.filter(h => h.hasKey || h.hasAppKey).length;
  const b = dash.data?.bastion;
  const kpis = el('div', { className: 'st-kpis' },
    tile('server', 'Serveurs', nf.format(sshList.length), sshList.length ? `${keys} par clé · ${sshList.length - keys} par mot de passe` : 'Aucun pour l’instant', 'st-main'),
    tile('plug', 'En ligne', `${online}/${sshList.length}`, down ? `${down} injoignable${down > 1 ? 's' : ''}` : 'Tous répondent', down ? 'warn' : ''),
    tile('terminal', 'Terminaux ouverts', nf.format(b?.terminals ?? 0), `${b?.sessions ?? 0} session${(b?.sessions ?? 0) > 1 ? 's' : ''} web active${(b?.sessions ?? 0) > 1 ? 's' : ''}`),
    tile('shield', 'Tentatives refusées · 24 h', nf.format(refused24 + sshFails), `${refused24} sur CometSSH · ${sshFails} sur les serveurs`, refused24 + sshFails ? 'warn' : ''),
    tile(worst === 'ok' ? 'check' : 'alert', 'Sécurité', worst === 'bad' ? 'Alerte' : alerts ? 'À surveiller' : 'RAS',
      dash.sec.size ? `${alerts} serveur${alerts > 1 ? 's' : ''} à regarder` : 'Analyse en cours…', 'sec ' + worst));

  // Mise à jour ciblée : la fenêtre n'est pas redessinée en entier toutes les 5 s (focus, tableaux ouverts, survol).
  if (!dash.els || !body.contains(dash.els.kpis)) {
    const grid = el('div', { className: 'st-grid' }), sec = el('div', { className: 'st-seclist' });
    dash.els = { kpis, grid, sec, cards: new Map(), secSig: '' };
    body.replaceChildren(kpis,
      el('section', { className: 'st-sec' }, el('div', { className: 'st-h' }, el('h3', { textContent: 'Serveurs' }),
        el('p', { textContent: 'Processeur sur les 3 dernières minutes, mémoire et disque, lus en direct par SSH.' })), grid),
      el('section', { className: 'st-sec' }, el('div', { className: 'st-h' }, el('h3', { textContent: 'Sécurité' }),
        el('p', { textContent: 'Ce qui frappe à la porte de CometSSH, et ce que les journaux de vos serveurs racontent sur les dernières 24 heures.' })), sec));
  } else {
    dash.els.kpis.replaceWith(kpis); dash.els.kpis = kpis;
  }
  const { grid, cards } = dash.els;
  if (!sshList.length) grid.replaceChildren(el('p', { className: 'help', textContent: 'Ajoutez un serveur pour voir ses statistiques.' }));
  else {
    // Une carte n'est refaite que si ses données ont changé ; l'ordre suit la liste.
    const next = sorted.map((h, i) => {
      const m = ms[i], sig = [h.name, JSON.stringify(h.look || {}), m.at || 0, m.error || '', m.data ? 1 : 0].join('|');
      const old = cards.get(h.id);
      if (old && old.sig === sig) return old.node;
      const fresh = hostCard(h, m);
      if (!old) { cards.set(h.id, { sig, node: fresh }); return fresh; }
      // La carte reste en place, seul son contenu change : pas de clignotement du survol, réticule et focus gardés.
      const node = old.node, hadFocus = node.contains(document.activeElement);
      const widths = [...node.querySelectorAll('.st-track i')].map(i => i.style.width);
      node.className = fresh.className;
      node.replaceChildren(...fresh.childNodes);
      const bars = [...node.querySelectorAll('.st-track i')];
      if (bars.length === widths.length) bars.forEach((b, k) => { const to = b.style.width; b.style.width = widths[k]; requestAnimationFrame(() => { b.style.width = to; }); });
      const sp = node.querySelector('.st-spark');
      if (sp?.onpointermove && dashPointer.inside(sp)) sp.onpointermove({ clientX: dashPointer.x, clientY: dashPointer.y });
      if (hadFocus) node.querySelector('button')?.focus();
      old.sig = sig;
      return node;
    });
    if (next.some((n, i) => grid.children[i] !== n) || grid.children.length !== next.length) grid.replaceChildren(...next);
    for (const id of cards.keys()) if (!sshList.some(h => h.id === id)) cards.delete(id);
  }
  // Sécurité : redessinée seulement quand une analyse, un évènement ou un blocage change.
  const secSig = JSON.stringify([ev.length, (dash.data?.blocked || []).length, sorted.map(h => { const x = dash.sec.get(h.id) || {}; return [h.id, x.busy, x.error, x.data?.at, x.data?.findings?.map(f => f.resolved || 0).join(), dash.m.get(h.id)?.error ? 1 : 0]; })]);
  if (secSig !== dash.els.secSig) {
    dash.els.secSig = secSig;
    const had = dash.els.sec.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
    $('#stTip').hidden = true;
    dash.els.sec.replaceChildren(bastionPanel(b, ev), ...sorted.filter(h => !dash.m.get(h.id)?.error || dash.sec.get(h.id)?.data).map(secCard));
    if (had) dash.els.sec.querySelector(`[aria-label="${CSS.escape ? CSS.escape(had) : had}"]`)?.focus();
  }
  body.scrollTop = keep;
}

function hostCard(h, m) {
  const head = el('div', { className: 'st-ch' }, avatar(h, 'av'),
    el('div', { className: 'hl' }, el('strong', { textContent: h.name }),
      el('small', { textContent: m.data?.linux ? `${m.data.os} · allumé depuis ${duration(m.data.uptime)}` : m.data ? m.data.os : sub(h) })),
    el('span', { className: 'st-state ' + (m.data ? 'on' : m.error ? 'off' : 'wait') },
      el('i'), m.data ? 'En ligne' : m.error ? 'Injoignable' : 'Connexion…'));
  const card = el('article', { className: 'st-card' + (m.error ? ' down' : '') }, head);
  if (m.error) {
    card.append(el('p', { className: 'st-err' }, icon('alert'), el('span', { textContent: m.error })),
      el('div', { className: 'row-end' }, button('refresh', 'Réessayer', () => { const c = dash.m.get(h.id); if (c) c.next = 0; refreshStats(); }, 'sm ghost')));
    return card;
  }
  if (!m.data) { card.append(el('div', { className: 'st-skel' }, el('span'), el('span'), el('span'))); return card; }
  if (!m.data.linux) { card.append(el('p', { className: 'help', textContent: 'Les statistiques détaillées ne sont disponibles que pour les serveurs Linux.' })); return card; }
  const d = m.data, hist = dash.hist.get(h.id) || [d.cpu];
  card.append(
    el('div', { className: 'st-cpu ' + level(d.cpu) },
      el('div', { className: 'st-cpuv' }, el('span', { textContent: 'Processeur' }), el('strong', { textContent: pct(d.cpu) }),
        el('small', { textContent: `${d.cpus} cœur${d.cpus > 1 ? 's' : ''}${d.load ? ` · charge ${d.load.map(v => v.toFixed(2).replace('.', ',')).join(' · ')}` : ''}` })),
      spark(hist)),
    el('div', { className: 'st-meters' },
      d.mem && stMeter('Mémoire', d.mem.used, d.mem.total),
      d.disk && stMeter('Disque', d.disk.used, d.disk.total, d.disk.mount !== '/' ? ' · ' + d.disk.mount : ''),
      d.swap && d.swap.total ? stMeter('Swap', d.swap.used, d.swap.total) : null));
  return card;
}

function bastionPanel(b, ev) {
  const now = Date.now(), days = [];
  for (let i = 6; i >= 0; i--) {
    const d0 = new Date(); d0.setHours(0, 0, 0, 0); d0.setDate(d0.getDate() - i);
    const d1 = d0.getTime() + 86400e3;
    const n = ev.filter(e => e.kind === 'refused' && Date.parse(e.at) >= d0 && Date.parse(e.at) < d1).length;
    days.push({ v: n, label: i === 0 ? 'Aujourd’hui' : d0.toLocaleDateString('fr', { weekday: 'long', day: 'numeric', month: 'long' }), short: i === 0 ? 'Auj.' : d0.toLocaleDateString('fr', { weekday: 'short' }).replace('.', '') });
  }
  const refused = ev.filter(e => e.kind === 'refused');
  const byIp = new Map();
  for (const e of refused) { const x = byIp.get(e.ip) || { ip: e.ip, n: 0, public: e.public }; x.n++; byIp.set(e.ip, x); }
  const top = [...byIp.values()].sort((a, c) => c.n - a.n).slice(0, 5);
  const count = k => ev.filter(e => e.kind === k).length;
  const blocked = dash.data?.blocked || [];
  const logins = [...new Map(ev.filter(e => e.kind === 'login').map(e => [e.ip, e])).values()].slice(0, 5);
  const stat = (ico, label, n, cls = '') => el('div', { className: 'st-mini ' + (n ? cls : '') }, icon(ico), el('strong', { textContent: nf.format(n) }), el('span', { textContent: label }));

  const panel = el('article', { className: 'st-card st-bastion' },
    el('div', { className: 'st-ch' }, el('span', { className: 'st-bmark' }, icon('shield')),
      el('div', { className: 'hl' }, el('strong', { textContent: 'CometSSH' }),
        el('small', { textContent: b ? `Allumé depuis ${duration(b.uptime)} · ${bytes(b.rss)} de mémoire utilisée` : '…' }))),
    el('div', { className: 'st-minis' },
      stat('lock', 'connexions refusées · 7 j', refused.length, 'warn'),
      stat('x', 'adresses bloquées maintenant', blocked.length, 'warn'),
      stat('server', 'serveurs interdits visés', count('forbidden'), 'warn'),
      stat('key', 'empreintes changées', count('fingerprint'), 'bad')),
    el('div', { className: 'st-bgrid' },
      el('div', {}, el('h4', { textContent: 'Connexions refusées par jour' }),
        columns(days.map(d => ({ v: d.v, label: d.label })), { axis: days.map(d => d.short) }),
        tableTwin('Connexions refusées sur CometSSH, 7 derniers jours', ['Jour', 'Refusées'], days.map(d => [d.label, String(d.v)]))),
      el('div', {}, el('h4', { textContent: 'Adresses les plus insistantes' }),
        top.length ? ranked(top.map(t => ({ label: t.ip, tag: t.public ? 'Internet' : 'Local', v: t.n, bad: t.public })))
          : el('p', { className: 'st-calm' }, icon('check'), 'Aucune tentative refusée sur 7 jours.'))),
    el('div', { className: 'st-bgrid' },
      el('div', {}, el('h4', { textContent: 'Bloquées en ce moment' }),
        blocked.length ? el('ul', { className: 'st-list' }, ...blocked.map(x => el('li', {}, el('code', { textContent: x.ip }),
          el('span', { textContent: `encore ${Math.max(1, Math.round((x.until - now) / 60e3))} min` }))))
          : el('p', { className: 'st-calm' }, icon('check'), 'Aucune adresse bloquée.')),
      el('div', {}, el('h4', { textContent: 'Dernières connexions réussies' }),
        logins.length ? el('ul', { className: 'st-list' }, ...logins.map(x => el('li', {}, el('code', { textContent: x.ip || '?' }),
          el('em', { className: 'st-tag' + (x.public ? ' pub' : ''), textContent: x.public ? 'Internet' : 'Local' }),
          el('span', { textContent: ago(x.at) }))))
          : el('p', { className: 'help', textContent: 'Aucune sur 7 jours.' }))));
  const px = dash.data?.proxy;
  if (px && px.level !== 'ok') panel.append(el('ul', { className: 'st-findings' }, el('li', { className: px.level === 'bad' ? 'alert' : 'warn' }, icon('alert'),
    el('span', {}, el('span', { textContent: px.text + ' ' }), el('button', { type: 'button', className: 'link', textContent: 'Voir les réglages', onclick: () => openSettings('security') })))));
  if (dash.data?.logFull) panel.append(el('p', { className: 'help st-note', textContent: `Le journal garde les ${nf.format(dash.data.logMax || 2000)} derniers évènements : il remonte ici au ${new Date(dash.data.logFrom).toLocaleDateString('fr')}.` }));
  return panel;
}

function ranked(rows) {
  const max = Math.max(1, ...rows.map(r => r.v));
  return el('div', { className: 'st-ranked' }, ...rows.map(r => {
    const row = el('div', { className: 'st-rk', tabIndex: 0 },
      el('span', { className: 'st-rkl' }, el('code', { textContent: r.label }), r.tag && el('em', { className: 'st-tag' + (r.bad ? ' pub' : ''), textContent: r.tag })),
      el('span', { className: 'st-rkb' }, el('i', { style: `width:${Math.max(3, r.v / max * 100)}%` }), el('b', { textContent: nf.format(r.v) })));
    tipFor(row, nf.format(r.v) + ' tentative' + (r.v > 1 ? 's' : ''), r.label + (r.extra ? ' · ' + r.extra : ''));
    return row;
  }));
}

/* « Que faire ? » sous chaque constat : quoi vérifier, et les commandes à taper sur le serveur (Debian / Ubuntu).
   Noms et adresses viennent des journaux du serveur : ils n'entrent dans une commande que s'ils ont une forme sûre. */
const SAFE_USER = /^[a-z_][a-z0-9_.-]{0,31}$/i, SAFE_IP = /^[0-9a-f:.]{2,45}$/i;
function howTo(key) {
  const i = key.indexOf(':'), kind = i < 0 ? key : key.slice(0, i), arg = i < 0 ? '' : key.slice(i + 1);
  const local = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|fe80:|fd)/i.test(ip);
  if (kind === 'login') {
    const at = arg.lastIndexOf('@'), user = arg.slice(0, at), ip = arg.slice(at + 1), ok = SAFE_USER.test(user) && SAFE_IP.test(ip);
    return {
      intro: `Quelqu’un est entré avec le compte ${user} depuis ${ip}, juste après plusieurs mots de passe refusés. Soit c’était vous (mot de passe mal tapé), soit un mot de passe a été deviné.`,
      check: [local(ip) ? `${ip} est une adresse de votre réseau local : retrouvez l’appareil (box, ordinateur, téléphone).` : `${ip} est une adresse Internet : était-ce la vôtre à ce moment-là (au travail, en 4G, par un VPN) ?`,
        'Regardez les connexions récentes de ce compte, et qui est connecté en ce moment.'],
      cmds: ok ? [['Connexions récentes de ce compte', `last -i ${user} | head -20`], ['Qui est connecté maintenant', 'who']] : [],
      bad: ['Coupez ses sessions et changez son mot de passe. Vérifiez ses clés SSH : supprimez celles que vous ne connaissez pas.',
        'Ensuite, n’autorisez plus que les clés SSH (voir « tentatives refusées »).'],
      badCmds: ok ? [['Couper ses sessions', `sudo pkill -KILL -u ${user}`], ['Changer son mot de passe', `sudo passwd ${user}`],
        ['Voir ses clés SSH autorisées', `sudo cat ~${user}/.ssh/authorized_keys`]] : [],
    };
  }
  if (kind === 'ssh-failed') return {
    intro: 'Des robots essaient des mots de passe sur le SSH de ce serveur. C’est courant dès qu’un port SSH est joignable depuis Internet ; le risque vient d’un mot de passe faible.',
    check: ['Les adresses viennent-elles d’Internet ou de votre réseau ? (liste « D’où viennent-elles » ci-dessous). Une adresse locale qui insiste mérite qu’on cherche l’appareil.',
      'Le port 22 de ce serveur est-il redirigé depuis votre box ? Si oui, c’est la cause : passez plutôt par un VPN.'],
    cmds: [['Réglages SSH actuels (lecture seule)', "sudo sshd -T | grep -Ei '^(passwordauthentication|permitrootlogin|port) '"]],
    bad: ['1. Protéger contre les essais répétés : fail2ban bannit temporairement une adresse IP après plusieurs mots de passe refusés (attention : peut aussi bloquer votre propre IP en cas d’erreurs répétées).',
      '2. ⚠️ ATTENTION (risque de vous enfermer dehors) : ne désactivez les mots de passe et le compte root que si vous avez DÉJÀ un utilisateur normal avec sudo ET une clé SSH qui fonctionne. Gardez cet onglet ouvert, testez la connexion par clé dans un second onglet, et seulement ensuite fermez celui-ci. Le fichier commence par 00 pour passer avant les autres réglages (SSH garde la première valeur lue).'],
    badCmds: [['Installer fail2ban (Debian/Ubuntu)', 'sudo apt install -y fail2ban && sudo systemctl enable --now fail2ban'],
      ['Vérifier les clés autorisées (avant de couper les mots de passe)', 'cat ~/.ssh/authorized_keys'],
      ['⚠️ Clés seulement, pas de root (après test d’une clé)', "printf 'PasswordAuthentication no\\nPermitRootLogin no\\n' | sudo tee /etc/ssh/sshd_config.d/00-durcissement.conf && sudo sshd -t && (sudo systemctl reload ssh || sudo systemctl reload sshd)"]],
  };
  if (kind === 'root') return {
    intro: `Le compte root s’est connecté depuis Internet (${arg}). Si c’est vous, rien d’anormal, mais root ne devrait pas pouvoir entrer directement.`,
    check: ['Était-ce vous, depuis cette adresse ?'],
    cmds: SAFE_IP.test(arg) ? [['Connexions récentes de root', 'last -i root | head -20']] : [],
    bad: ['Si ce n’est pas vous : changez le mot de passe de root et vérifiez ses clés autorisées.',
      '⚠️ ATTENTION (risque de vous enfermer dehors) : avant d’interdire la connexion SSH de root, vérifiez qu’un autre compte utilisateur avec sudo fonctionne bien dans un second onglet.'],
    badCmds: [['Changer le mot de passe de root', 'sudo passwd root'], ['Voir les clés de root', 'sudo cat /root/.ssh/authorized_keys'],
      ['⚠️ Interdire root en SSH (après test d’un compte sudo)', "echo 'PermitRootLogin no' | sudo tee /etc/ssh/sshd_config.d/00-root.conf && sudo sshd -t && (sudo systemctl reload ssh || sudo systemctl reload sshd)"]],
  };
  if (kind === 'scan') return {
    intro: 'Une adresse a essayé beaucoup de ports différents : quelqu’un cherche ce qui est ouvert. Le pare-feu les a bloqués, c’est pour cela que vous le voyez.',
    check: ['Rien d’urgent si le pare-feu bloque. Vérifiez seulement que les ports « ouverts au réseau » (en bas de la carte) sont tous utiles.'],
    cmds: [['État du pare-feu', 'sudo ufw status verbose'], ['Ports ouverts et programmes', 'sudo ss -tlnp']],
    bad: ['Si le balayage vient de votre réseau local, cherchez l’appareil : un objet connecté infecté balaie souvent ses voisins.'],
    badCmds: [],
  };
  if (kind === 'sudo' || kind === 'su') return {
    intro: `Plusieurs mots de passe refusés pour « ${kind} » : quelqu’un a essayé de devenir administrateur. Souvent, c’est simplement une faute de frappe.`,
    check: ['Le journal indique quel compte a essayé, et quand : était-ce vous ?'],
    cmds: [['Qui a essayé, et quand', kind === 'sudo' ? "sudo journalctl -t sudo --since -24h | grep -Ei 'incorrect|failure'" : "sudo journalctl --since -24h | grep -Ei 'FAILED SU|su.*authentication failure'"]],
    bad: ['Si ce n’est pas vous : la personne a déjà un accès au serveur. Changez le mot de passe du compte concerné et regardez ses connexions récentes (commande last).'],
    badCmds: [],
  };
  if (kind === 'user') {
    const ok = SAFE_USER.test(arg);
    return {
      intro: `Le compte ${arg} a été créé sur ce serveur dans les dernières 24 heures. CometSSH ne sait pas qui l’a créé : vérifiez que c’est voulu.`,
      check: ['Si c’est vous (ou un logiciel que vous avez installé), cliquez sur « Résolu ».',
        'Sinon, regardez quand il a été créé, ses groupes (« sudo » ou « adm » = droits élevés), ses clés SSH et ses connexions.'],
      cmds: ok ? [['Quand et comment il a été créé', 'sudo journalctl -t useradd --since -48h'], ['Ses groupes', `id ${arg}`],
        ['Ses clés SSH', `sudo ls -la ~${arg}/.ssh/`], ['Ses connexions', `last ${arg} | head`]] : [],
      bad: ['Si ce n’est pas vous : verrouillez-le sans le supprimer (pour garder les traces), coupez ses sessions, changez les mots de passe du serveur et considérez qu’il a pu être compromis.'],
      badCmds: ok ? [['Verrouiller le compte', `sudo usermod -L -e 1 ${arg}`], ['Couper ses sessions', `sudo pkill -KILL -u ${arg}`]] : [],
    };
  }
  if (kind === 'port') {
    const port = /^\d{1,5}$/.test(arg) ? arg : '';
    return {
      intro: `Un service sensible écoute sur toutes les interfaces (port ${arg}) : n’importe quel appareil du réseau, voire d’Internet, peut lui parler. Ces services sont rarement faits pour ça.`,
      check: ['En avez-vous besoin depuis d’autres machines ? Si non, faites-le écouter sur 127.0.0.1 dans sa configuration.',
        'Si oui, limitez-le à votre réseau avec le pare-feu. Si vous gardez ce choix, cliquez sur « Résolu » : l’alerte restera masquée tant que rien ne change.'],
      cmds: port ? [['Quel programme écoute', `sudo ss -tlnp 'sport = :${port}'`]] : [],
      bad: ['Pour le réserver au réseau local avec ufw (adaptez la plage à la vôtre). Ces règles ne s’appliquent que si ufw est actif : vérifiez avec « sudo ufw status ».'],
      badCmds: port ? [['Autoriser seulement le réseau local', `sudo ufw allow from 192.168.1.0/24 to any port ${port} && sudo ufw deny ${port}`]] : [],
    };
  }
  // Mises à jour (lues en lecture seule) : CometSSH ne lance jamais ces commandes lui-même.
  const MGR = {
    apt: { see: 'sudo apt update && apt list --upgradable', all: 'sudo apt update && sudo apt upgrade',
      auto: ['Installer les correctifs de sécurité automatiquement', 'sudo apt install unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades'],
      why: 'cat /var/run/reboot-required.pkgs' },
    dnf: { see: 'sudo dnf check-update', sec: 'sudo dnf upgrade --security', all: 'sudo dnf upgrade',
      auto: ['Installer les correctifs automatiquement', 'sudo dnf install dnf-automatic && sudo systemctl enable --now dnf-automatic-install.timer'],
      why: 'sudo dnf needs-restarting -r' },
    apk: { see: 'sudo apk update && apk -u list', all: 'sudo apk update && sudo apk upgrade', why: '' },
  };
  if (kind === 'updates' && MGR[arg]) {
    const m = MGR[arg];
    return {
      intro: 'Des correctifs de sécurité sont disponibles pour ce serveur mais pas encore installés. Ils corrigent des failles connues, souvent déjà exploitées : mieux vaut les installer rapidement.',
      checkTitle: 'Voir', check: ['La liste vient du serveur, à la date indiquée sous la carte. Rafraîchissez-la pour voir exactement ce qui attend.'],
      cmds: [['Rafraîchir la liste et voir les mises à jour', m.see]],
      badTitle: 'Installer', bad: ['Faites-le à un moment calme : un service peut redémarrer pendant l’installation. Ensuite, cliquez sur « Analyser » : le constat disparaît.',
        ...(m.auto ? ['Pour ne plus y penser, le système peut installer seul les correctifs de sécurité.'] : [])],
      badCmds: [...(m.sec ? [['Installer seulement les correctifs de sécurité', m.sec]] : []), ['Tout mettre à jour', m.all], ...(m.auto ? [m.auto] : [])],
      note: 'Commandes à taper sur ce serveur, par exemple dans un terminal CometSSH. CometSSH ne les lance jamais lui-même : il lit seulement la liste tenue par le système.',
    };
  }
  if (kind === 'reboot' && MGR[arg]) {
    const m = MGR[arg];
    return {
      intro: 'Des mises à jour déjà installées (souvent le noyau ou des bibliothèques du système) ne seront actives qu’après un redémarrage. D’ici là, l’ancienne version, peut-être vulnérable, tourne encore.',
      checkTitle: 'Voir', check: ['Choisissez un moment où personne n’a besoin de ce serveur ni de ses services.'],
      cmds: m.why ? [['Ce qui demande le redémarrage', m.why]] : [],
      badTitle: 'Redémarrer', bad: ['Le serveur sera injoignable une ou deux minutes. Les terminaux ouverts sur lui se fermeront.'],
      badCmds: [['Redémarrer maintenant', 'sudo reboot']],
      note: 'Commande à taper sur ce serveur. CometSSH ne redémarre jamais un serveur lui-même.',
    };
  }
  return null;
}
function howToBox(hostId, key) {
  const a = howTo(key);
  if (!a) return null;
  /* Les journaux peuvent être imités par n'importe quel compte du serveur (commande logger) : jamais de commande qui couperait
     ou verrouillerait root (pkill -KILL -u root arrête tout le système), même si un constat le désigne. */
  const rootDanger = ([, c]) => /\b(pkill -KILL -u|usermod -L -e 1) root$/.test(c);
  const dropped = a.badCmds.some(rootDanger);
  a.badCmds = a.badCmds.filter(c => !rootDanger(c));
  const cmd = ([label, c]) => el('div', { className: 'st-cmd' }, el('span', { textContent: label }),
    el('code', { textContent: c }),
    el('button', { type: 'button', className: 'link', textContent: 'Copier', 'aria-label': 'Copier : ' + label,
      onclick: () => navigator.clipboard?.writeText(c).then(() => toast('Commande copiée', 'ok'), () => toast('Copie impossible : sélectionnez la commande', 'error')) }));
  const box = el('details', { className: 'st-howto' }, el('summary', {}, icon('info'), el('span', { textContent: 'Que faire ?' })),
    el('div', { className: 'st-hbody' },
      el('p', { textContent: a.intro }),
      el('h5', { textContent: a.checkTitle || 'Vérifier' }), el('ul', {}, ...a.check.map(t => el('li', { textContent: t }))), ...a.cmds.map(cmd),
      el('h5', { textContent: a.badTitle || 'Si ce n’est pas normal' }), el('ul', {}, ...a.bad.map(t => el('li', { textContent: t }))), ...a.badCmds.map(cmd),
      dropped && el('p', { className: 'st-hnote', textContent: 'Pour root, pas de commande qui coupe ses sessions ou verrouille le compte : cela arrêterait le serveur.' }),
      el('p', { className: 'st-hnote', textContent: a.note || 'Commandes à taper sur ce serveur (Debian, Ubuntu), par exemple dans un terminal CometSSH. Ce constat vient des journaux du serveur, que n’importe quel compte peut imiter : vérifiez avant d’agir.' })));
  const id = hostId + ' ' + key;   // ouvert ou fermé : gardé quand la carte est redessinée
  box.open = !!dash.howOpen?.has(id);
  box.ontoggle = () => { dash.howOpen ||= new Set(); box.open ? dash.howOpen.add(id) : dash.howOpen.delete(id); };
  return box;
}

// Un constat : son texte et, s'il peut l'être, son bouton « Résolu » (ou « Rétablir » une fois résolu).
const ACK_HELP = {
  event: 'Masquer. Revient si cela se reproduit.',
  window: 'Masquer. Revient si le nombre double, ou si cela dure encore dans 24 h.',
  state: 'Masquer tant que la situation ne change pas (risque accepté).',
};
function findingRow(h, f) {
  const li = el('li', { className: f.level + (f.resolved ? ' done' : '') }, icon(f.resolved ? 'check' : f.level === 'info' ? 'info' : 'alert'),
    el('span', { className: 'st-ft' }, el('span', { textContent: f.text }),
      f.resolved ? el('small', { textContent: `Marqué résolu ${ago(new Date(f.resolved).toISOString())}` })
        : f.back ? el('small', { className: 'st-back', textContent: 'Revenu après « Résolu » : cela s’est reproduit ou aggravé' }) : null,
      !f.resolved && f.key && f.level !== 'info' ? howToBox(h.id, f.key) : null));
  if (f.key && f.level !== 'info') {
    const b = el('button', { type: 'button', className: 'btn st-ack' + (f.resolved ? '' : ' quiet'), title: f.resolved ? 'Afficher de nouveau ce constat' : ACK_HELP[f.kind] || '' },
      icon(f.resolved ? 'undo' : 'check'), el('span', { textContent: f.resolved ? 'Rétablir' : 'Résolu' }));
    b.setAttribute('aria-label', `${f.resolved ? 'Rétablir' : 'Marquer comme résolu'} : ${f.text}`);
    b.onclick = () => ackFinding(h, f, !!f.resolved, b);
    li.append(b);
  }
  return li;
}
async function ackFinding(h, f, undo, btn) {
  busy(btn, true);
  try {
    const data = await api(`/api/stats/host/${h.id}/ack`, 'POST', { key: f.key, ...(undo && { undo: true }) });
    dash.sec.set(h.id, { data });
    if (!undo) toast('Marqué résolu : il reviendra si cela se reproduit', 'ok');
  } catch (err) { busy(btn, false); return toast(err.message, 'error'); }
  markAlert();
  if (dash.open) paintStats();
}

// Ligne « Mises à jour » de la carte : nombre, dont sécurité, redémarrage, date de la liste lue sur le serveur.
const MGR_NAME = { apt: 'apt', dnf: 'dnf', apk: 'apk' };
function updatesFact(u) {
  if (!u) return 'Inconnu (système non reconnu : apt, dnf ou apk attendu)';
  const parts = [u.total ? `${nf.format(u.total)} en attente${u.security ? `, dont ${nf.format(u.security)} de sécurité` : u.security === 0 ? ', aucune de sécurité' : ''}` : 'À jour'];
  if (u.reboot) parts.push('redémarrage nécessaire');
  if (u.listAt) parts.push(`liste du ${new Date(u.listAt).toLocaleDateString('fr', { day: 'numeric', month: 'short' })}`);
  parts.push(MGR_NAME[u.manager]);
  return parts.join(' · ');
}
function secCard(h) {
  const s = dash.sec.get(h.id) || {}, d = s.data;
  const lv = d ? SEC_LEVEL[d.level] : null;
  const head = el('div', { className: 'st-ch' }, avatar(h, 'av'),
    el('div', { className: 'hl' }, el('strong', { textContent: h.name }),
      el('small', { textContent: s.busy ? 'Analyse en cours…' : d ? `Analysé ${ago(new Date(d.at).toISOString())}${d.source ? ' · ' + (d.source === 'journal' ? 'journal systemd' : d.source) : ''}` : s.error || 'Pas encore analysé' })),
    lv ? el('span', { className: 'st-lv ' + d.level, title: lv[2] }, icon(lv[0]), lv[1]) : null,
    iconBtn('refresh', 'Analyser ' + h.name, () => scanHost(h, true), 'st-again' + (s.busy ? ' st-busy' : '')));
  const card = el('article', { className: 'st-card st-seccard' + (d ? ' ' + d.level : '') }, head);
  if (!d) {
    if (s.error) card.append(el('p', { className: 'st-err' }, icon('alert'), el('span', { textContent: s.error })));
    else card.append(el('div', { className: 'st-skel' }, el('span'), el('span')));
    return card;
  }
  const shown = d.findings.filter(f => !f.resolved), done = d.findings.filter(f => f.resolved);
  if (shown.length) card.append(el('ul', { className: 'st-findings' }, ...shown.map(f => findingRow(h, f))));
  if (!d.readable) {
    const cmd = `sudo usermod -aG adm ${d.user}`;
    card.append(el('div', { className: 'note' }, icon('info'), el('span', {},
      `CometSSH se connecte en ${d.user}, qui ne peut pas lire les journaux. Sur Debian ou Ubuntu, ajoutez-le au groupe adm, puis analysez de nouveau : `,
      el('code', { textContent: cmd }), ' ', el('button', { type: 'button', className: 'link', textContent: 'Copier', onclick: () => navigator.clipboard?.writeText(cmd).then(() => toast('Commande copiée', 'ok')) }))));
  } else if (!shown.length) {
    card.append(el('p', { className: 'st-calm' }, icon('check'), done.length ? 'Rien de nouveau depuis vos dernières vérifications.' : 'Rien d’anormal sur les dernières 24 heures.'));
  }
  if (done.length) {
    const box = el('details', { className: 'st-done' }, el('summary', {}, icon('check'),
      el('span', { textContent: `${done.length} constat${done.length > 1 ? 's' : ''} marqué${done.length > 1 ? 's' : ''} résolu${done.length > 1 ? 's' : ''}` })),
      el('ul', { className: 'st-findings' }, ...done.map(f => findingRow(h, f))));
    box.open = !!dash.doneOpen?.has(h.id);
    box.ontoggle = () => { dash.doneOpen ||= new Set(); box.open ? dash.doneOpen.add(h.id) : dash.doneOpen.delete(h.id); };
    card.append(box);
  }
  if (d.readable) {
    const hours = d.ssh.hourly.map((v, i) => ({ v, label: i === 23 ? 'Dernière heure' : `Il y a ${23 - i} à ${24 - i} h` }));
    card.append(el('div', { className: 'st-bgrid' },
      el('div', {}, el('h4', {}, 'Tentatives SSH refusées', el('span', { className: 'st-count', textContent: nf.format(d.ssh.failed) })),
        columns(hours, { cls: 'thin', axis: ['il y a 24 h', 'il y a 12 h', 'maintenant'] }),
        tableTwin(`Tentatives SSH refusées sur ${h.name}, par heure`, ['Période', 'Tentatives'], hours.map(x => [x.label, String(x.v)]))),
      el('div', {}, el('h4', { textContent: 'D’où viennent-elles' }),
        d.ssh.attackers.length ? ranked(d.ssh.attackers.slice(0, 5).map(a => ({ label: a.ip, tag: a.public ? 'Internet' : 'Local', bad: a.public, v: a.n || a.probes,
          extra: a.users.length ? 'comptes essayés : ' + a.users.join(', ') : '' })))
          : el('p', { className: 'st-calm' }, icon('check'), 'Aucune tentative refusée.'))));
  }
  const facts = [];
  facts.push(['Pare-feu', d.fw.blocked ? `${nf.format(d.fw.blocked)} paquets bloqués · ${d.fw.scans.length} balayage${d.fw.scans.length > 1 ? 's' : ''}` : d.readable ? 'Aucun paquet bloqué journalisé' : '—']);
  facts.push(['fail2ban', !d.f2b.installed ? 'Non installé' : d.f2b.readable ? `${d.f2b.banned ?? 0} adresse${(d.f2b.banned ?? 0) > 1 ? 's' : ''} bannie${(d.f2b.banned ?? 0) > 1 ? 's' : ''} · ${d.f2b.total ?? 0} au total` : 'Installé (état réservé à root)']);
  facts.push(['Mises à jour', updatesFact(d.updates)]);
  facts.push(['sudo / su', `${d.sudoFail} échec${d.sudoFail > 1 ? 's' : ''} sudo · ${d.suFail} échec${d.suFail > 1 ? 's' : ''} su`]);
  const exposed = d.ports.filter(p => p.exposed);
  const ports = el('div', { className: 'st-ports' }, ...(exposed.length ? exposed.map(p => el('span', { className: 'st-port' + (p.risky ? ' risky' : ''), title: p.risky ? 'Service sensible exposé à tout le réseau' : 'Ouvert sur le réseau' },
    el('b', { textContent: p.port }), p.name && el('span', { textContent: p.name }))) : [el('span', { className: 'help', textContent: d.ports.length ? 'Aucun port ouvert au réseau (seulement en local)' : 'Liste des ports indisponible (ss absent)' })]));
  card.append(el('dl', { className: 'st-facts' }, ...facts.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]),
    el('dt', { textContent: 'Ports ouverts' }), el('dd', {}, ports)));
  return card;
}
