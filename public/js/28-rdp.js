/* ---------- Bureau distant RDP (passerelle optionnelle Devolutions Gateway / IronRDP) ----------
   Ouvre le client web officiel IronRDP (/jet/webapp/client/) dans un onglet CometSSH.
   Désactivé par défaut tant que RDP_GATEWAY_URL n'est pas configuré (0 ressource). */
let rdpAvailable = false;

function openRdp(host) {
  if (!host) return;
  const existing = tabs.find(t => t.kind === 'rdp' && t.hostId === host.id);
  if (existing) return select(existing);

  const addr = `${host.address}:${host.port || 3389}`;
  const frame = el('iframe', {
    className: 'rdp-frame',
    src: '/jet/webapp/client/',
    title: `Bureau RDP · ${host.name}`,
    allow: 'clipboard-read; clipboard-write; fullscreen',
  });

  const copyChip = (label, val) => {
    const b = el('button', {
      type: 'button',
      className: 'rdp-chip',
      title: `Copier ${label} : ${val}`,
      onclick: async () => {
        try { await navigator.clipboard.writeText(val); toast(`${label} copié`, 'ok'); }
        catch { prompt(`Copier ${label} :`, val); }
      },
    }, el('span', { textContent: label }), el('code', { textContent: val }), icon('copy'));
    return b;
  };

  const fullBtn = iconBtn('monitor', 'Plein écran', () => {
    if (document.fullscreenElement === stage) document.exitFullscreen?.();
    else stage.requestFullscreen?.().catch(() => {});
  }, 'rdp-tb');
  const reloadBtn = iconBtn('refresh', 'Recharger le client IronRDP', () => { frame.src = '/jet/webapp/client/'; }, 'rdp-tb');

  const topbar = el('div', { className: 'rdp-info-bar' },
    el('span', { className: 'rdp-pill-name' }, icon('monitor'), el('strong', { textContent: host.name }), el('small', { textContent: 'IronRDP' })),
    copyChip('Hôte', addr),
    host.username ? copyChip('Utilisateur', host.domain ? `${host.domain}\\${host.username}` : host.username) : '',
    el('span', { className: 'spacer' }),
    reloadBtn,
    fullBtn);

  const stage = el('div', { className: 'rdp-stage' }, topbar, frame);
  const box = el('div', { className: 'term rdpbox', hidden: true }, stage);

  const t = {
    kind: 'rdp',
    hostId: host.id,
    box,
    state: 'on',
    onShow() { frame.focus?.(); },
    dispose() { frame.src = 'about:blank'; },
  };
  addTab(t, 'Bureau', 'monitor');
  setState(t, 'on');
}
