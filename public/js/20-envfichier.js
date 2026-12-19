/* ---------- Assistant .env (Paramètres › Sécurité › Accès réseau) ----------
   Une question par écran ; le serveur vérifie chaque réponse avec les règles du démarrage (src/envcheck.js)
   et écrit le fichier. CometSSH ne modifie pas son .env : vous copiez le fichier et redémarrez le conteneur. */
const envWizard = (() => {
  const D = $('#envDialog'), F = $('#envForm'), body = $('#envBody'), next = $('#envNext'), back = $('#envBack');
  let cur = null, a = {}, idx = 0, preview = null;

  // Adresse IPv4 privée de la page (http://192.168.1.20:3077) : sert à proposer la plage du réseau local.
  const pageIp = () => /^(10|172\.(1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+(\.\d+)?$/.test(location.hostname) && location.hostname.split('.').length === 4 ? location.hostname : '';
  const lanRange = () => pageIp() ? pageIp().split('.').slice(0, 3).join('.') + '.0/24' : '';

  // Écrans : visible(a) décide s'il s'affiche, fields = réponses vérifiées en quittant l'écran.
  const STEPS = [
    { id: 'access', title: 'Comment ouvrez-vous CometSSH ?', render: () => options('access', [
      ['lan', 'home', 'Par l’adresse IP, à la maison', 'Comme http://192.168.1.20:3077, depuis le réseau local. Simple, mais rien n’est chiffré.'],
      ['vpn', 'shield', 'Par l’adresse IP, et depuis l’extérieur avec un VPN', 'WireGuard, Tailscale, OpenVPN… Le VPN chiffre le trajet quand vous n’êtes pas chez vous.'],
      ['domain', 'globe', 'Par un nom de domaine en HTTPS', 'Derrière un reverse proxy (Nginx Proxy Manager, Cosmos, Caddy, Traefik…). La solution recommandée.']]) },
    { id: 'domain', title: 'Quel est votre nom de domaine ?', visible: () => a.access === 'domain', fields: ['domain'], render: () => [
      field('domain', 'Nom de domaine', { placeholder: 'ssh.mondomaine.fr', mono: true },
        'Celui que vous taperez dans le navigateur, sans https://. Il doit déjà pointer vers votre reverse proxy.'),
      el('div', { className: 'note' }, icon('info'), el('span', { textContent: 'CometSSH n’acceptera plus que ce nom : l’adresse IP redirigera vers https://' + (a.domain || 'votre-domaine') + '. Préparez le reverse proxy avant de redémarrer.' }))] },
    { id: 'proxy', title: 'Où est installé le reverse proxy ?', visible: () => a.access === 'domain', fields: ['proxyIp'], render: () => {
      const extra = el('div', { className: 'ew-extra' });
      const fill = () => extra.replaceChildren(...(a.proxy === 'other' ? [field('proxyIp', 'Adresse IP de la machine du proxy', { placeholder: '192.168.1.2', mono: true, inputmode: 'decimal' },
          'Seule cette machine pourra annoncer l’adresse réelle des visiteurs (TRUST_PROXY).')]
        : a.proxy === 'host' ? [el('label', { className: 'check ew-check' }, el('input', { type: 'checkbox', checked: !!a.bindLocal, onchange: e => { a.bindLocal = e.target.checked; } }),
          el('span', {}, el('strong', { textContent: 'Joignable uniquement par le proxy' }), el('small', { textContent: 'L’accès direct par l’adresse IP est coupé (BIND=127.0.0.1). Le proxy doit alors viser http://127.0.0.1:' + (a.port || '3077') + '.' })))]
        : [el('p', { className: 'help', textContent: 'Rien à ajouter si le proxy vise http://127.0.0.1:3077 (proxy en réseau « host », comme Cosmos), ou s’il partage le réseau Docker de CometSSH et vise http://cometssh:3000 : il est alors reconnu tout seul. Dans les autres cas, Paramètres › Sécurité vous donnera la ligne TRUST_PROXY à ajouter.' })]));
      fill();
      return [options('proxy', [
        ['docker', 'cube', 'Sur la même machine, dans Docker', 'Nginx Proxy Manager, Cosmos, Traefik… en conteneur. Le cas le plus courant.'],
        ['host', 'server', 'Sur la même machine, installé directement', 'Caddy ou Nginx installés sans Docker.'],
        ['other', 'router', 'Sur une autre machine', 'Un routeur, un autre serveur ou un autre NAS fait le proxy.']], fill), extra];
    } },
    { id: 'allow', title: 'Quels serveurs CometSSH peut-il joindre ?', fields: ['allowList'], render: () => {
      const extra = el('div', { className: 'ew-extra' });
      const fill = () => {
        if (a.allow !== 'list') return extra.replaceChildren(el('p', { className: 'help', textContent: 'Pratique, mais si votre session était volée, l’intrus pourrait viser n’importe quelle adresse depuis CometSSH.' }));
        const f = field('allowList', 'Serveurs autorisés', { placeholder: '192.168.1.0/24, vps.exemple.net', mono: true },
          'Séparés par des virgules. Une plage s’écrit 192.168.1.0/24 (de .1 à .254) ; *.mondomaine.fr accepte tous les noms du domaine (s’ils pointent vers une adresse locale, ajoutez aussi sa plage).');
        const lan = lanRange(), input = f.querySelector('input');
        const add = v => { const list = (input.value.trim() ? input.value.split(/[\s,;]+/) : []).filter(Boolean); if (!list.includes(v)) list.push(v); input.value = a.allowList = list.join(', '); input.focus(); };
        const ideas = [lan && [lan, 'Mon réseau local'], ...hosts.map(h => h.address).filter((x, i, l) => l.indexOf(x) === i).slice(0, 6).map(x => [x, x])].filter(Boolean);
        extra.replaceChildren(f, ideas.length ? el('div', { className: 'ew-ideas' }, el('span', { className: 'help', textContent: 'Ajouter :' }),
          ...ideas.map(([v, t]) => el('button', { type: 'button', className: 'chip', onclick: () => add(v) }, icon('plus'), t + (t !== v ? ' · ' + v : '')))) : '');
      };
      fill();
      return [options('allow', [
        ['all', 'globe', 'Tous', 'Aucune limite.'],
        ['list', 'shield', 'Seulement ceux que je choisis', 'Recommandé : votre réseau local, votre VPN, vos serveurs loués.']], fill), extra];
    } },
    { id: 'machine', title: 'Derniers détails', fields: ['port', 'puid', 'pgid', 'name'], render: () => [
      el('p', { className: 'ew-lead', textContent: 'Reprenez les valeurs de votre .env actuel. Le plus souvent, il n’y a rien à changer.' }),
      el('div', { className: 'grid3' },
        field('port', 'Port', { placeholder: '3077', inputmode: 'numeric' }, null),
        field('puid', 'PUID', { placeholder: '1000', inputmode: 'numeric' }, null),
        field('pgid', 'PGID', { placeholder: '1000', inputmode: 'numeric' }, null)),
      el('p', { className: 'help', textContent: 'Port : celui de l’adresse http://IP:port (3077 si vous ne l’avez jamais changé). PUID et PGID : le propriétaire du dossier data/, tels qu’ils sont réglés aujourd’hui.' }),
      el('details', { className: 'ew-adv', open: !!a.name }, el('summary', { textContent: 'Deux installations de CometSSH sur la même machine ?' }),
        field('name', 'Nom de cette installation', { placeholder: 'cometssh-test', mono: true },
          'Seulement si votre .env contient déjà CONTAINER_NAME : recopiez sa valeur. Changer ce nom crée un nouveau conteneur à côté de l’ancien.'))] },
    { id: 'done', title: 'Votre fichier .env', render: renderDone },
  ];
  const steps = () => STEPS.filter(s => !s.visible || s.visible());

  // Choix en cartes (un seul possible), clavier compris.
  function options(name, list, onPick) {
    const box = el('div', { className: 'ew-opts', role: 'radiogroup' });
    const pick = (v, focus) => {
      a[name] = v;
      for (const b of box.children) { const on = b.dataset.v === v; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); }
      onPick?.();
    };
    for (const [v, ico, t, d] of list) {
      const b = el('button', { type: 'button', className: 'ew-opt', role: 'radio', onclick: () => pick(v) },
        el('span', { className: 'ew-ico' }, icon(ico)), el('span', { className: 'hl' }, el('strong', { textContent: t }), el('small', { textContent: d })), el('span', { className: 'ew-dot' }));
      b.dataset.v = v; box.append(b);
    }
    box.onkeydown = e => {
      const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!d) return;
      e.preventDefault(); const vals = list.map(x => x[0]); pick(vals[(vals.indexOf(a[name]) + d + vals.length) % vals.length], true);
    };
    pick(list.some(x => x[0] === a[name]) ? a[name] : list[0][0]);
    return box;
  }
  function field(name, label, { placeholder = '', mono = false, inputmode } = {}, help) {
    const input = el('input', { name, value: a[name] || '', placeholder, spellcheck: false, autocapitalize: 'none', className: mono ? 'ew-mono' : '', oninput: e => { a[name] = e.target.value; err.textContent = ''; } });
    if (inputmode) input.inputMode = inputmode;
    const err = el('p', { className: 'error', role: 'alert' }); err.dataset.for = name;
    return el('label', { className: 'field' }, el('span', { textContent: label }), input, help && el('small', { className: 'help', textContent: help }), err);
  }

  function show(i) {
    const list = steps(); idx = Math.max(0, Math.min(i, list.length - 1)); cur = list[idx];
    const last = cur.id === 'done';
    $('#envCount').textContent = last ? 'Terminé' : `Étape ${idx + 1} sur ${list.length - 1}`;
    $('#envBar').style.width = (last ? 100 : idx / (list.length - 1) * 100) + '%';
    body.replaceChildren(el('h3', { className: 'ew-q', textContent: cur.title }), ...[cur.render()].flat().filter(Boolean));
    body.scrollTop = 0;
    back.hidden = idx === 0;
    next.hidden = last; $('#envCancel').textContent = last ? 'Fermer' : 'Annuler';
    setTimeout(() => body.querySelector('input:not([type=checkbox]),[aria-checked=true]')?.focus({ preventScroll: true }), 40);
  }

  // Vérifie les réponses auprès du serveur ; les erreurs de l'écran courant le bloquent.
  async function check() {
    try { preview = await api('/api/envfile/preview', 'POST', { answers: a }); return true; }
    catch (x) {
      const errs = x.data?.errors || {}, mine = (cur.fields || []).filter(f => errs[f]);
      if (!x.data?.errors) { toast(x.message, 'error'); return false; }
      if (!mine.length) return 'later';
      for (const f of mine) { const p = body.querySelector(`[data-for=${f}]`); if (p) p.textContent = errs[f]; }
      body.querySelector(`[name=${mine[0]}]`)?.focus();
      return false;
    }
  }
  F.onsubmit = async e => {
    e.preventDefault();
    if (cur.id === 'done') return;
    busy(next, true); const ok = await check(); busy(next, false);
    if (ok) show(idx + 1);
  };
  back.onclick = () => show(idx - 1);

  // Dernier écran : ce qui change, le fichier (clé masquée), puis la marche à suivre.
  let fileVals = {};
  function renderDone() {
    const v = preview.vars, rows = [];
    const diff = (label, now, then) => { if ((now || '') !== (then || '')) rows.push([label, then ? (now ? 'modifié' : 'retiré') : 'ajouté', now || then]); };
    diff('Domaine (DOMAIN)', v.DOMAIN, fileVals.domain);
    diff('Proxy sur une autre machine (TRUST_PROXY)', v.TRUST_PROXY, fileVals.trustProxy);
    diff('Serveurs joignables (SSH_ALLOW)', v.SSH_ALLOW, (fileVals.sshAllow || []).join(', '));
    diff('PUID', v.PUID, fileVals.puid); diff('PGID', v.PGID, fileVals.pgid);
    const port = v.PORT || '3077', ip = pageIp() || 'IP-de-la-machine';
    const url = v.DOMAIN ? 'https://' + v.DOMAIN : `http://${ip}:${port}`;
    const target = a.proxy === 'host' ? `http://127.0.0.1:${port}` : `http://${ip}:${port}`;
    // La clé de chiffrement ne quitte jamais la machine : la commande la reprend dans le .env actuel.
    const pre = el('pre', { className: 'ew-file', textContent: preview.text });
    const cmd = el('pre', { className: 'ew-file ew-cmd', textContent: preview.command });
    const copyBtn = button('copy', 'Copier la commande', () => copyText(preview.command, 'Commande copiée'), 'primary');
    const code = t => el('code', { textContent: t });
    const li = (...k) => el('li', {}, ...k);
    const stepsList = el('ol', { className: 'ew-next' },
      li('Sur la machine, ouvrez un terminal dans le dossier de CometSSH (celui qui contient ', code('.env'), ') et collez la commande ci-dessus. Elle écrit le nouveau ', code('.env'), ' en y reprenant votre clé de chiffrement, garde l’ancien en ', code('.env.bak'), ' et protège les deux (', code('chmod 600'), '). Lancée ailleurs, elle ne modifie rien.'),
      v.DOMAIN && li('Dans le reverse proxy, créez l’entrée ', el('strong', { textContent: v.DOMAIN }), ' vers ', el('strong', { textContent: target }), ', avec les WebSockets activés et un certificat HTTPS.'),
      li('Appliquez : ', code('docker compose up -d'), '. CometSSH redémarre : les terminaux ouverts seront coupés quelques secondes.'),
      li('Rouvrez ', el('strong', { textContent: url }), v.DOMAIN ? ' et vérifiez ici, dans Sécurité, que « Reverse proxy » affiche « Proxy reconnu ».' : '.'),
      a.access === 'vpn' && li('Depuis l’extérieur : connectez d’abord le VPN, puis ouvrez la même adresse. N’ouvrez jamais de port de votre box vers CometSSH.'));
    return [
      el('div', { className: 'ew-changes' }, rows.length
        ? [el('strong', { textContent: 'Ce qui change par rapport à maintenant' }), el('ul', {}, ...rows.map(([l, w, val]) => el('li', {}, el('span', { textContent: l }), el('span', { className: 'chip ' + (w === 'retiré' ? '' : 'ok'), textContent: w }), el('code', { textContent: val }))))]
        : el('span', {}, icon('check'), 'Mêmes réglages réseau qu’aujourd’hui.')),
      a.access === 'lan' && el('div', { className: 'note warn' }, icon('alert'), el('span', { textContent: 'En HTTP, mot de passe et commandes circulent en clair sur le réseau. Pratique à la maison ; pour plus de sécurité, passez par un domaine en HTTPS ou un VPN.' })),
      el('div', { className: 'ew-filebox' }, el('div', { className: 'ew-filebar' }, icon('file'), el('span', { textContent: 'Nouveau .env (aperçu)' })), pre),
      el('div', { className: 'note' }, icon('lock'), el('span', { textContent: 'Votre clé de chiffrement n’apparaît pas ici et ne quitte jamais la machine : la commande la reprend dans votre .env actuel.' })),
      el('div', { className: 'ew-filebox' }, el('div', { className: 'ew-filebar' }, icon('terminal'), el('span', { textContent: 'Commande à coller sur la machine' }), el('span', { className: 'spacer' }), copyBtn), cmd),
      el('h4', { className: 'ew-h', textContent: 'Ensuite' }), stepsList];
  }

  async function open() {
    try { fileVals = await api('/api/envfile'); } catch (x) { return toast(x.message, 'error'); }
    const proxyIps = fileVals.trustProxy && !/^(1|true|yes|oui|0|false|no|non)$/.test(fileVals.trustProxy) ? fileVals.trustProxy : '';
    a = { access: fileVals.domain ? 'domain' : 'lan', domain: fileVals.domain, proxy: proxyIps ? 'other' : 'docker', proxyIp: proxyIps,
      allow: fileVals.sshAllow.length ? 'list' : 'all', allowList: fileVals.sshAllow.join(', '),
      port: !fileVals.domain && location.port && location.port !== '3077' ? location.port : '', puid: fileVals.puid, pgid: fileVals.pgid };
    show(0);
    D.showModal();
  }
  return { open };
})();
