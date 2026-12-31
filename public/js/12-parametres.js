/* ---------- Paramètres ---------- */
// Confirmation d'identité : mot de passe actuel (+ code 2FA si active). action(valeurs) appelle le serveur ;
// la fenêtre reste ouverte et affiche l'erreur tant que l'action échoue.
function confirmIdentity({ title = 'Confirmez votre identité', detail, ok = 'Confirmer', danger = false, totp = false }, action) {
  return new Promise(resolve => {
    const d = $('#authDialog'), f = $('#authForm'), b = $('#authOk'), err = $('#authError');
    f.reset(); err.textContent = '';
    $('#authTitle').textContent = title; $('#authDetail').textContent = detail;
    $('#authCodeField').hidden = !totp;
    b.textContent = ok; b.className = 'btn ' + (danger ? 'danger' : 'primary');
    let result = null;
    f.elements.code.oninput = formatOtp;
    f.onsubmit = async e => {
      e.preventDefault();
      if (!f.elements.current.value) { err.textContent = 'Saisissez votre mot de passe actuel.'; return f.elements.current.focus(); }
      if (totp && !f.elements.code.value) { err.textContent = 'Saisissez le code de vérification.'; return f.elements.code.focus(); }
      busy(b, true); err.textContent = '';
      try { result = await action({ current: f.elements.current.value, ...(totp && { code: f.elements.code.value }) }); d.close(); }
      catch (x) {
        err.textContent = x.message;
        const input = f.elements[x.data?.field === 'code' ? 'code' : 'current'];
        if (x.data?.field === 'code' || x.data?.field === 'current') { input.value = ''; input.focus(); }
        else if (x.data?.field) { result = x; d.close(); }   // erreur sur un champ du formulaire d'origine
      }
      busy(b, false);
    };
    d.onclose = () => resolve(result);
    openModal(d); f.elements.current.focus();
  });
}
let acct = null;                                     // état du compte (GET /api/account)
const loadAccount = async () => (acct = await api('/api/account'));
function meter(input) {
  const m = el('div', { className: 'meter' }, el('span', { className: 'bars' }, el('i'), el('i'), el('i'), el('i')), el('span', { className: 'mt' }));
  m.dataset.score = 0;
  input.addEventListener('input', () => { const n = pwScore(input.value); m.dataset.score = n; m.lastChild.textContent = PW_LABELS[n]; });
  return m;
}
const group = (title, text, ...kids) => el('div', { className: 'set-group' },
  el('div', { className: 'set-row-head' }, el('h3', {}, ...[title].flat()), text && el('p', { textContent: text })), ...kids);
const fieldEl = (label, input, help) => el('label', { className: 'field' }, el('span', { textContent: label }), input, help && el('small', { className: 'help', textContent: help }));
const pill = (on, yes, no) => el('span', { className: 'pill' + (on ? ' on' : '') }, el('i'), on ? yes : no);
const skeleton = body => body.replaceChildren(...[0, 1].map(() => el('div', { className: 'set-group' },
  el('span', { className: 'shim', style: 'height:12px;width:30%' }), el('span', { className: 'shim', style: 'height:34px;width:100%' }))));
function device(ua = '') {
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Navigateur';
  const o = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return { label: o ? `${b} · ${o}` : b, mobile: /Mobi|iPhone|Android/.test(ua) };
}
function showCodes(box, codes, done, doneLabel = 'Terminé') {
  const text = 'CometSSH · codes de secours (' + new Date().toLocaleDateString('fr-FR') + ')\nChaque code ne sert qu’une fois.\n\n' + codes.join('\n') + '\n';
  const check = el('input', { type: 'checkbox' }), finish = button('check', doneLabel, done, 'primary');
  finish.disabled = true; check.onchange = () => { finish.disabled = !check.checked; };
  box.replaceChildren(
    el('div', { className: 'note warn' }, icon('alert'), el('span', { textContent: 'Conservez ces codes en lieu sûr (gestionnaire de mots de passe). Ils permettent de vous connecter si vous perdez votre téléphone. Ils ne seront plus affichés.' })),
    el('div', { className: 'codes' }, ...codes.map(c => el('code', { textContent: c }))),
    el('div', { className: 'row-end' },
      button('copy', 'Copier', () => copyText(text, 'Codes copiés')),
      button('download', 'Télécharger', () => {
        const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: 'cometssh-codes-de-secours.txt' });
        a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      })),
    el('label', { className: 'check' }, check, el('span', { textContent: 'J’ai mis ces codes en lieu sûr' })),
    el('div', { className: 'row-end' }, finish));
  finish.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function renderAccount(body, saved) {
  if (acct.mode === 'password') {
    const user = el('input', { name: 'username', maxLength: 32, autocomplete: 'username', spellcheck: false, autocapitalize: 'none', placeholder: 'admin' });
    const pw = el('input', { type: 'password', autocomplete: 'new-password', placeholder: `${RULES.passwordMin} caractères minimum` });
    const pw2 = el('input', { type: 'password', autocomplete: 'new-password' });
    const err = el('p', { className: 'error', role: 'alert' });
    const f = el('form', { className: 'set-form', noValidate: true },
      el('div', { className: 'note' }, icon('info'), el('span', { textContent: 'Vous vous connectez avec le mot de passe unique défini dans APP_PASSWORD. Créez un compte avec identifiant : il le remplacera et permettra d’activer la double authentification.' })),
      fieldEl('Identifiant', user), el('div', { className: 'grid2' }, fieldEl('Mot de passe', pw), fieldEl('Confirmation', pw2)), meter(pw), err,
      el('div', { className: 'row-end' }, el('button', { className: 'btn primary', textContent: 'Créer le compte' })));
    f.onsubmit = async e => {
      e.preventDefault(); err.textContent = '';
      const bad = accountError(user.value, pw.value, pw2.value);
      if (bad) return err.textContent = bad;
      const r = await confirmIdentity({ detail: 'Saisissez le mot de passe actuel (APP_PASSWORD).', ok: 'Créer le compte' },
        v => api('/api/account', 'PUT', { ...v, username: user.value.trim(), password: pw.value }));
      if (r instanceof Error) return err.textContent = r.message;
      if (r) { loginMode = 'account'; $('#whoami').textContent = r.user; toast('Compte créé : connectez-vous désormais avec votre identifiant', 'ok'); showSection('account'); }
    };
    return body.append(group('Créer votre compte', null, f));
  }
  // Identifiant
  const user = el('input', { value: acct.user, maxLength: 32, autocomplete: 'username', spellcheck: false, autocapitalize: 'none' });
  const userErr = el('p', { className: 'error', role: 'alert' }), userBtn = el('button', { className: 'btn primary', textContent: 'Enregistrer', disabled: true });
  user.oninput = () => { userBtn.disabled = user.value.trim() === acct.user || !user.value.trim(); userErr.textContent = ''; };
  const uf = el('form', { className: 'set-form', noValidate: true }, fieldEl('Identifiant', user, 'Utilisé pour vous connecter. 2 à 32 caractères : lettres, chiffres, . _ - @'), userErr, el('div', { className: 'row-end' }, userBtn));
  uf.onsubmit = async e => {
    e.preventDefault();
    const v = user.value.trim();
    if (!USERNAME_RE.test(v)) return userErr.textContent = RULES.usernameHelp + '.';
    const r = await confirmIdentity({ detail: `Votre identifiant deviendra « ${v} ».`, ok: 'Changer l’identifiant', totp: acct.totp },
      x => api('/api/account', 'PUT', { ...x, username: v }));
    if (r instanceof Error) return userErr.textContent = r.message;
    if (r) { acct.user = r.user; $('#whoami').textContent = r.user; userBtn.disabled = true; saved(Promise.resolve(true)); toast('Identifiant modifié', 'ok'); }
  };
  // Mot de passe
  const pw = el('input', { type: 'password', autocomplete: 'new-password', placeholder: `${RULES.passwordMin} caractères minimum` });
  const pw2 = el('input', { type: 'password', autocomplete: 'new-password' });
  const pwErr = el('p', { className: 'error', role: 'alert' });
  const pf = el('form', { className: 'set-form', noValidate: true },
    el('input', { type: 'text', autocomplete: 'username', value: acct.user, hidden: true, readOnly: true }),   // pour les gestionnaires de mots de passe
    el('div', { className: 'grid2' }, fieldEl('Nouveau mot de passe', pw), fieldEl('Confirmation', pw2)), meter(pw), pwErr,
    el('div', { className: 'row-end' }, el('button', { className: 'btn primary', textContent: 'Changer le mot de passe' })));
  pf.onsubmit = async e => {
    e.preventDefault(); pwErr.textContent = '';
    const bad = accountError(undefined, pw.value, pw2.value);
    if (bad) return pwErr.textContent = bad;
    const r = await confirmIdentity({ detail: 'Vos autres appareils seront déconnectés.', ok: 'Changer le mot de passe', totp: acct.totp },
      x => api('/api/account', 'PUT', { ...x, password: pw.value }));
    if (r instanceof Error) return pwErr.textContent = r.message;
    if (r) {
      pf.reset(); pw.dispatchEvent(new Event('input')); saved(Promise.resolve(true));
      toast('Mot de passe changé' + (r.closed ? ` · ${r.closed} autre${r.closed > 1 ? 's' : ''} session${r.closed > 1 ? 's' : ''} fermée${r.closed > 1 ? 's' : ''}` : ''), 'ok');
    }
  };
  body.append(group('Identifiant', null, uf), group('Mot de passe', 'Changer de mot de passe déconnecte vos autres appareils.', pf),
    el('button', { type: 'button', className: 'set-jump', onclick: () => showSection('security') }, icon('shield'),
      el('span', {}, el('strong', { textContent: 'Double authentification' }), el('span', { textContent: acct.totp ? 'Active' : 'Non activée : protégez votre compte avec un second facteur' })),
      icon('chevron')));
}

const IDLE_OPTS = [[15, '15 min'], [30, '30 min'], [60, '1 h'], [240, '4 h'], [0, 'Jamais']];
const MAX_OPTS = [[8, '8 h'], [12, '12 h'], [24, '24 h'], [168, '7 jours']];
function choice(label, help, opts, value, onPick) {
  const seg = el('div', { className: 'seg wrap', role: 'radiogroup', ariaLabel: label }, ...opts.map(([v, t]) => {
    const b = el('button', { type: 'button', textContent: t, onclick: () => {
      for (const x of seg.children) x.setAttribute('aria-pressed', x === b);
      onPick(v);
    } });
    b.setAttribute('aria-pressed', v === value); b.setAttribute('role', 'radio');
    return b;
  }));
  return el('div', { className: 'set-choice' }, el('div', {}, el('strong', { textContent: label }), el('p', { textContent: help })), seg);
}
function renderSecurity(body, saved) {
  const tfa = el('div', { className: 'tfa' });
  if (acct.mode === 'password') {
    tfa.append(el('div', { className: 'note' }, icon('info'), el('span', { textContent: 'La double authentification nécessite un compte avec identifiant.' })),
      el('div', { className: 'row-end' }, button('user', 'Créer mon compte', () => showSection('account'), 'primary')));
  } else if (!acct.totp) {
    tfa.append(el('ul', { className: 'bullets' },
      el('li', { textContent: 'À chaque connexion, un code à 6 chiffres vous sera demandé en plus du mot de passe.' }),
      el('li', { textContent: 'Compatible Google Authenticator, Microsoft Authenticator, Aegis, 2FAS, 1Password, Bitwarden…' })),
      el('div', { className: 'row-end' }, button('shield', 'Activer la double authentification', () => enable2fa(tfa), 'primary')));
  } else {
    const left = acct.recoveryLeft;
    tfa.append(el('div', { className: 'kv' },
      el('span', { textContent: 'Codes de secours' }),
      el('strong', { className: left <= 2 ? 'low' : '', textContent: `${left} restant${left > 1 ? 's' : ''} sur 10` })),
      el('div', { className: 'row-end' },
        button('refresh', 'Régénérer les codes de secours', async () => {
          const r = await confirmIdentity({ detail: 'Les anciens codes de secours ne fonctionneront plus.', ok: 'Régénérer', totp: true },
            v => api('/api/account/2fa/recovery', 'POST', v));
          if (r) { acct.recoveryLeft = 10; showCodes(tfa, r.codes, () => showSection('security')); }
        }),
        button('x', 'Désactiver', async () => {
          const r = await confirmIdentity({ title: 'Désactiver la double authentification ?', detail: 'Seul votre mot de passe protégera alors votre compte.', ok: 'Désactiver', danger: true, totp: true },
            v => api('/api/account/2fa/disable', 'POST', v));
          if (r) { toast('Double authentification désactivée', 'info'); showSection('security'); }
        }, 'danger')));
  }
  body.append(group(['Double authentification ', acct.mode === 'account' && pill(acct.totp, 'Active', 'Inactive')],
    'Un code temporaire généré par une application sur votre téléphone, en plus du mot de passe.', tfa));

  // Clés d'accès (Passkeys / WebAuthn)
  const pks = acct.passkeys || [];
  if (typeof passkeysAvailable !== 'undefined') passkeysAvailable = pks.length > 0;
  const pkBox = el('div', { className: 'stack' });
  if (acct.mode !== 'account') {
    pkBox.append(el('p', { className: 'muted', textContent: 'Créez d’abord un compte administrateur (section Compte) pour utiliser les passkeys.' }));
  } else if (!acct.passkeyEligible) {
    pkBox.append(el('p', { className: 'muted', textContent: 'Les passkeys (Face ID, Touch ID, Windows Hello, YubiKey) nécessitent un nom de domaine en HTTPS (DOMAIN) ou localhost.' }));
  } else {
    if (pks.length) {
      pkBox.append(el('div', { className: 'sessions' }, ...pks.map(pk =>
        el('div', { className: 'sess' },
          el('span', { className: 'hico' }, icon('key')),
          el('span', { className: 'hl' },
            el('span', { className: 'hn', textContent: pk.name }),
            el('span', { className: 'hs', textContent: `Ajoutée ${pk.createdAt ? ago(pk.createdAt) : ''}${pk.lastUsed ? ` · utilisée ${ago(pk.lastUsed)}` : ''}` })),
          iconBtn('trash', 'Supprimer cette passkey', () => removePasskeyFlow(pk))))));
    } else {
      pkBox.append(el('p', { className: 'muted', textContent: 'Aucune passkey enregistrée. Ajoutez votre téléphone, ordinateur ou clé matérielle pour vous connecter en 1 seconde.' }));
    }
    pkBox.append(el('div', { className: 'row-end' }, button('key', 'Ajouter une passkey', () => addPasskeyFlow(), 'primary')));
  }
  body.append(group(['Clés d’accès (Passkeys) ', acct.mode === 'account' && pill(pks.length > 0, `${pks.length} active${pks.length > 1 ? 's' : ''}`, 'Aucune')],
    'Connexion biométrique ou clé matérielle (Face ID, Touch ID, Windows Hello, YubiKey). Votre mot de passe reste utilisable en secours.', pkBox));

  // Durée des sessions
  const put = patch => saved(api('/api/settings', 'PUT', patch).then(r => { acct.policy = { idle: r.idle, maxHours: r.maxHours }; activity.setIdle(r.idle); return true; },
    err => { toast(err.message, 'error'); return false; }));
  body.append(group('Durée des sessions', 'S’applique tout de suite, y compris aux sessions déjà ouvertes.',
    choice('Déconnexion après inactivité', 'Sans clic ni frappe au clavier pendant cette durée. Un terminal qui affiche des journaux sans que vous tapiez compte comme inactif.',
      IDLE_OPTS, acct.policy.idle, v => put({ idle: v })),
    choice('Durée maximale', 'Reconnexion obligatoire après ce délai, même en cas d’activité.', MAX_OPTS, acct.policy.maxHours, v => put({ maxHours: v }))));

  // Réseau (réglé dans .env : affiché ici pour information)
  const net = acct.network || {};
  const row = (label, value, hint, good) => el('div', { className: 'kv net' },
    el('span', {}, el('span', { textContent: label }), hint && el('small', { textContent: hint })),
    el('strong', { className: good === false ? 'low' : '' }, ...[value].flat()));
  body.append(group('Accès réseau', 'Ces réglages se font dans le fichier .env du serveur, pas depuis l’interface : une session volée ne peut pas les modifier.',
    row('Adresse', net.domain ? 'https://' + net.domain : location.host, net.domain ? 'Domaine (DOMAIN) : seul ce nom est accepté' : 'Pas de domaine défini (DOMAIN)'),
    row('Connexion chiffrée', net.https ? 'HTTPS' : 'HTTP', net.https ? null : 'Fonctionne, mais déconseillé : rien n’est chiffré. Passez en HTTPS ou par un VPN', net.https),
    row('Serveurs joignables', net.allow ? net.allow.map(a => el('code', { textContent: a })) : 'Tous',
      net.allow ? 'Liste SSH_ALLOW' : 'Limitez-les avec SSH_ALLOW (ex. 192.168.1.0/24)'),
    proxyRow(net.proxy),
    el('div', { className: 'row-end' }, button('file', 'Préparer le fichier .env…', () => envWizard.open(), 'primary'))));

  const [g2fa, _gPk, gIdle, gNet] = body.children;
  // Sessions
  const list = el('div', { className: 'sessions' }, ...acct.sessions.map(x => {
    const d = device(x.ua);
    return el('div', { className: 'sess' + (x.current ? ' cur' : '') },
      el('span', { className: 'hico' }, icon(d.mobile ? 'phone' : 'monitor')),
      el('span', { className: 'hl' }, el('span', { className: 'hn' }, d.label, x.current && el('span', { className: 'chip ok', textContent: 'Cet appareil' })),
        el('span', { className: 'hs', textContent: `${x.ip || 'IP inconnue'} · connecté ${x.at ? ago(new Date(x.at).toISOString()) : ''}`
          + (x.current ? '' : ` · actif ${ago(new Date(x.seen).toISOString())}`) })),
      !x.current && iconBtn('logout', 'Déconnecter cette session', async () => {
        await api('/api/account/sessions/revoke', 'POST', { id: x.id }).catch(e => toast(e.message, 'error'));
        toast('Session fermée', 'ok'); showSection('security');
      }));
  }));
  const n = acct.sessions.filter(x => !x.current).length;
  body.append(group('Sessions actives', 'Navigateurs actuellement connectés à CometSSH.', list,
    n > 0 && el('div', { className: 'row-end' }, button('logout', `Déconnecter les ${n > 1 ? n + ' ' : ''}autre${n > 1 ? 's' : ''} session${n > 1 ? 's' : ''}`, async () => {
      if (!await ask({ title: 'Déconnecter les autres sessions ?', detail: 'Les terminaux et explorateurs ouverts sur ces appareils seront fermés.', ok: 'Déconnecter', danger: true })) return;
      const r = await api('/api/account/sessions/revoke', 'POST', { id: 'others' });
      toast(`${r.closed} session${r.closed > 1 ? 's' : ''} fermée${r.closed > 1 ? 's' : ''}`, 'ok'); showSection('security');
    }))));
  const gLock = acct.lock && lockGroup(acct.lock);
  const sum = securitySummary({ g2fa, gIdle, gNet, gSess: body.lastElementChild, gLock });
  body.prepend(sum);
  if (gLock) sum.after(gLock);
}

// Résumé : un verdict, puis chaque point à vérifier (et les conseils), avec un lien vers le réglage concerné.
// Compte verrouillé après trop d'essais ratés (seuls les appareils déjà connus entrent) : explication et déblocage.
function lockGroup(lock) {
  return group('Compte verrouillé', 'Après de nombreux essais de connexion ratés, les nouveaux appareils sont refusés, même avec le bon mot de passe. Les appareils déjà connectés ces 30 derniers jours, comme celui-ci, entrent toujours.',
    el('div', { className: 'kv' }, el('span', { textContent: 'Verrouillé' }),
      el('strong', { className: 'low', textContent: `${ago(new Date(lock.since).toISOString())} · ${lock.n} essais ratés${lock.ip ? ' · dernier depuis ' + lock.ip : ''}` })),
    el('p', { className: 'help', textContent: 'Si ce n’est pas vous, gardez le verrou et changez votre mot de passe. Sans accès à CometSSH, débloquez sur le serveur : docker exec cometssh touch data/debloquer' }),
    el('div', { className: 'row-end' }, button('shield', 'Débloquer le compte', async () => {
      const r = await confirmIdentity({ title: 'Débloquer le compte ?', detail: 'Les nouveaux appareils pourront de nouveau se connecter.', ok: 'Débloquer', totp: acct.totp },
        v => api('/api/account/unlock', 'POST', v));
      if (r) { acct.lock = null; toast('Compte débloqué', 'ok'); showSection('security'); }
    }, 'primary')));
}

function securitySummary({ g2fa, gIdle, gNet, gSess, gLock }) {
  const net = acct.network || {}, items = [], good = [];
  const add = (severity, text, target) => items.push({ level: severity, text, target });
  if (gLock) add('bad', 'Compte verrouillé pour les nouveaux appareils après de nombreux essais ratés', gLock);
  if (acct.mode === 'password') add('warn', 'Pas de compte avec identifiant : la double authentification est impossible', g2fa);
  else if (!acct.totp) add('warn', 'Double authentification inactive : votre mot de passe suffit à entrer', g2fa);
  else if (acct.recoveryLeft <= 2) add('warn', `Plus que ${acct.recoveryLeft} code${acct.recoveryLeft > 1 ? 's' : ''} de secours : régénérez-les`, g2fa);
  else good.push('Double authentification active');
  if (net.weakKey) add('bad', 'MASTER_KEY trop simple : elle protège tous vos identifiants. Ne la changez pas sur place ; la marche à suivre est rappelée dans les journaux du conteneur', gNet);
  if (net.https) good.push('Connexion chiffrée (HTTPS)'); else add('warn', 'Connexion non chiffrée (HTTP) : passez par un domaine en HTTPS ou un VPN', gNet);
  if (net.proxy?.level === 'bad') add('bad', 'Reverse proxy : réglage dangereux, les adresses des visiteurs peuvent être falsifiées', gNet);
  else if (net.proxy?.level === 'warn') add('warn', 'Reverse proxy à vérifier', gNet);
  if (net.allow) good.push('Serveurs joignables limités'); else add('tip', 'Conseil : limitez les serveurs joignables avec SSH_ALLOW', gNet);
  if (acct.policy?.idle === 0) add('tip', 'Conseil : choisissez une déconnexion après inactivité', gIdle);
  else good.push('Déconnexion après inactivité');
  const others = (acct.sessions || []).filter(x => !x.current).length;
  const problems = items.filter(x => x.level !== 'tip').length, tips = items.length - problems;
  const severity = items.some(x => x.level === 'bad') ? 'bad' : problems ? 'warn' : 'ok';
  const title = problems ? `${problems} point${problems > 1 ? 's' : ''} à vérifier` : 'Tout est en ordre';
  const detail = [tips && `${tips} conseil${tips > 1 ? 's' : ''}`, `${others ? others + ' autre' + (others > 1 ? 's' : '') : 'aucun autre'} appareil${others > 1 ? 's' : ''} connecté${others > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
  const jump = target => () => { target?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' }); target?.classList.add('flash'); setTimeout(() => target?.classList.remove('flash'), 1200); };
  return el('div', { className: 'set-group sec-sum ' + severity },
    el('div', { className: 'ss-head' }, el('span', { className: 'ss-ico' }, icon(severity === 'ok' ? 'check' : 'alert')),
      el('span', { className: 'hl' }, el('strong', { textContent: title }), el('small', {}, el('span', { textContent: detail }),
        others ? el('button', { type: 'button', className: 'link', textContent: ' Voir', onclick: jump(gSess) }) : ''))),
    items.length ? el('ul', { className: 'ss-list' }, ...items.map(x => el('li', { className: x.level },
      icon(x.level === 'tip' ? 'info' : 'alert'), el('span', { textContent: x.text }),
      el('button', { type: 'button', className: 'link', textContent: 'Régler', onclick: jump(x.target) })))) : '',
    good.length ? el('div', { className: 'ss-good' }, ...good.map(t => el('span', { className: 'chip ok' }, icon('check'), t))) : '');
}

/* Mise en place de la 2FA, commune aux Paramètres et à l'assistant.
   r : réponse de /api/account/2fa/start ; onEnabled(res) reçoit les codes de secours ; cancel : bouton Annuler (facultatif). */
function totpSetupForm(r, { onEnabled, cancel, cancelLabel = 'Annuler' }) {
  const qr = el('div', { className: 'qr' }); qr.innerHTML = r.svg;   // SVG produit par notre serveur
  const code = el('input', { className: 'code otp', inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 7, placeholder: '000 000', 'aria-label': 'Code à 6 chiffres' });
  const err = el('p', { className: 'error', role: 'alert' }), ok = el('button', { className: 'btn primary', textContent: 'Vérifier et activer' });
  const secret = r.secret.match(/.{1,4}/g).join(' ');
  const f = el('form', { className: 'tfa-setup', noValidate: true },
    el('div', { className: 'tfa-steps' },
      el('div', { className: 'tfa-step' }, el('b', { textContent: '1' }), el('div', {},
        el('strong', { textContent: 'Scannez ce QR code' }), el('p', { textContent: 'Avec votre application d’authentification (Aegis, Google Authenticator, 2FAS, Bitwarden…).' }),
        qr,
        el('details', {}, el('summary', { textContent: 'Impossible de scanner ? Saisir la clé à la main' }),
          el('div', { className: 'secret' }, el('code', { textContent: secret }), iconBtn('copy', 'Copier la clé', () => copyText(r.secret, 'Clé copiée'), 'sm'))))),
      el('div', { className: 'tfa-step' }, el('b', { textContent: '2' }), el('div', {},
        el('strong', { textContent: 'Saisissez le code affiché' }), el('p', { textContent: 'Le code à 6 chiffres change toutes les 30 secondes.' }),
        code, err))),
    el('div', { className: 'row-end' }, cancel && button(null, cancelLabel, cancel, 'ghost'), ok));
  code.oninput = e => { formatOtp(e); err.textContent = ''; if (/^\d{3} \d{3}$/.test(code.value)) f.requestSubmit(); };
  f.onsubmit = async e => {
    e.preventDefault();
    if (ok.disabled) return;
    if (!/^\d{3} ?\d{3}$/.test(code.value)) { err.textContent = 'Saisissez les 6 chiffres.'; return code.focus(); }
    busy(ok, true);
    try { const res = await api('/api/account/2fa/enable', 'POST', { code: code.value }); busy(ok, false); onEnabled(res); }
    catch (x) { err.textContent = x.message; code.value = ''; code.focus(); busy(ok, false); }
  };
  setTimeout(() => code.focus(), 0);
  return f;
}

async function enable2fa(box) {
  const r = await confirmIdentity({ title: 'Activer la double authentification', detail: 'Confirmez votre mot de passe pour commencer.', ok: 'Continuer' },
    v => api('/api/account/2fa/start', 'POST', v));
  if (!r) return;
  box.replaceChildren(totpSetupForm(r, {
    cancel: () => showSection('security'),
    onEnabled(res) {
      acct.totp = true; acct.recoveryLeft = 10;
      toast('Double authentification activée', 'ok');
      if (res.closed) toast(`${res.closed} autre${res.closed > 1 ? 's' : ''} session${res.closed > 1 ? 's' : ''} fermée${res.closed > 1 ? 's' : ''}`, 'info');
      const head = box.closest('.set-group').querySelector('.pill'); head?.replaceWith(pill(true, 'Active', 'Inactive'));
      showCodes(box, res.codes, () => showSection('security'));
    },
  }));
}

/* ---------- Sauvegarde : export et restauration, au choix des éléments ---------- */
const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;
function checkRow(label, hint, checked = true) {
  const input = el('input', { type: 'checkbox', checked });
  const row = el('label', { className: 'pick' }, input, el('span', {}, el('strong', { textContent: label }), hint && el('small', { textContent: hint })));
  return { row, input };
}
/* Choix des serveurs à exporter, rangés par groupe (ordre de Paramètres › Organisation). Replié par défaut : « Tous · Choisir… ».
   Cocher un groupe coche ses serveurs ; un groupe en partie choisi s'affiche à moitié coché. */
// startEmpty : aucun serveur coché au départ (lancer une commande : on choisit, rien n'est pris d'office).
function hostPicker(list, onChange, { startEmpty = false } = {}) {
  const sel = new Set(startEmpty ? [] : list.map(h => h.id)), openGroups = new Set();
  const names = [...new Set([...list].sort(byGroup).map(h => h.group || ''))];
  const count = el('span', { className: 'hp-count' });
  const toggle = el('button', { type: 'button', className: 'link hp-toggle' });
  const all = el('button', { type: 'button', className: 'link', textContent: 'Tout', onclick: () => { list.forEach(h => sel.add(h.id)); paint(); } });
  const none = el('button', { type: 'button', className: 'link', textContent: 'Aucun', onclick: () => { sel.clear(); paint(); } });
  const groupsBox = el('div', { className: 'hp-groups', hidden: true });
  toggle.onclick = () => { groupsBox.hidden = !groupsBox.hidden; paint(); };
  const box = el('div', { className: 'hp' }, el('div', { className: 'hp-head' }, count, el('span', { className: 'hp-acts' }, all, none, toggle)), groupsBox);
  function paint() {
    const n = sel.size, total = list.length;
    count.textContent = n === total ? `Les ${plural(total, 'serveur')}` : n ? `${n} sur ${plural(total, 'serveur')}` : 'Aucun serveur choisi';
    count.classList.toggle('none', !n);
    toggle.textContent = groupsBox.hidden ? 'Choisir…' : 'Replier';
    all.hidden = n === total; none.hidden = !n;
    if (!groupsBox.hidden) groupsBox.replaceChildren(...names.map(g => {
      const members = list.filter(h => (h.group || '') === g).sort(byGroup), on = members.filter(h => sel.has(h.id)).length;
      const gIn = el('input', { type: 'checkbox', checked: on === members.length, 'aria-label': `Tous les serveurs ${g ? 'du groupe ' + g : 'sans groupe'}` });
      gIn.indeterminate = on > 0 && on < members.length;
      gIn.onchange = () => { for (const h of members) gIn.checked ? sel.add(h.id) : sel.delete(h.id); openGroups.add(g); paint(); };
      const isOpen = openGroups.has(g) || names.length === 1;
      const head = el('div', { className: 'hp-ghead' }, gIn,
        el('button', { type: 'button', className: 'hp-gname', 'aria-expanded': String(isOpen), onclick: () => { isOpen ? openGroups.delete(g) : openGroups.add(g); paint(); } },
          g ? groupBadge(g) : icon('server'), el('span', { className: 'hp-gn', textContent: g || 'Sans groupe' }), el('small', { textContent: `${on}/${members.length}` }), icon('chevron')));
      const rows = isOpen && el('div', { className: 'hp-hosts' }, ...members.map(h => {
        const cb = el('input', { type: 'checkbox', checked: sel.has(h.id) });
        cb.onchange = () => { cb.checked ? sel.add(h.id) : sel.delete(h.id); paint(); };
        return el('label', { className: 'hp-host' + (sel.has(h.id) ? ' on' : ''), title: sub(h) }, cb, avatar(h, 'av mini'), el('span', { textContent: h.name }));
      }));
      return el('div', { className: 'hp-group' + (isOpen ? ' open' : '') }, head, rows || '');
    }));
    onChange();
  }
  box.selected = () => list.filter(h => sel.has(h.id)).map(h => h.id);
  box.paint = paint;
  return box;
}
/* Restauration d'une sauvegarde : zone de dépôt, puis choix serveur par serveur. Servie dans Paramètres › Sauvegarde
   et dans l'assistant de première installation (onDone remplace alors le rechargement de l'application). */
function restorePanel({ onDone } = {}) {
  const picker = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
  const drop = el('button', { type: 'button', className: 'drop', onclick: () => picker.click() }, icon('upload'),
    el('span', {}, el('strong', { textContent: 'Choisir un fichier de sauvegarde' }), el('small', { textContent: 'ou le déposer ici · fichier .json exporté par CometSSH' })));
  const restoreBox = el('div', { className: 'set-form' });
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]); };
  picker.onchange = () => { if (picker.files[0]) readFile(picker.files[0]); picker.value = ''; };
  async function readFile(f) {
    restoreBox.replaceChildren();
    const fail = msg => restoreBox.replaceChildren(el('div', { className: 'note error' }, icon('alert'), el('span', { textContent: msg })));
    if (f.size > 12 * 1024 * 1024) return fail('Fichier trop gros pour être une sauvegarde de CometSSH.');
    let file;
    try { file = JSON.parse(await f.text()); } catch { return fail('Ce fichier n’est pas une sauvegarde de CometSSH (contenu illisible).'); }
    if (!['cometssh-sauvegarde', 'bastion-sauvegarde'].includes(file?.format)) return fail('Ce fichier n’est pas une sauvegarde de CometSSH.');
    if (file.sealed) showSealed(file, f.name); else showRestore(file, f.name);
  }
  const fileDate = file => { const d = new Date(file.createdAt); return isNaN(d) ? 'Date inconnue' : 'Créée le ' + d.toLocaleString('fr', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  // Fichier entièrement chiffré : on demande la phrase, le serveur le déchiffre, puis on montre son contenu.
  function showSealed(file, name) {
    const sp = el('input', { type: 'password', autocomplete: 'off', placeholder: 'Phrase choisie lors de l’export' });
    const err = el('p', { className: 'error', role: 'alert' });
    const openBtn = button('lock', 'Ouvrir le fichier', openIt, 'primary');
    async function openIt() {
      if (!sp.value) { err.textContent = 'Saisissez la phrase de passe de la sauvegarde.'; return sp.focus(); }
      busy(openBtn, true); err.textContent = '';
      try { const inner = await api('/api/backup/open', 'POST', { file, passphrase: sp.value }); showRestore(inner, name, sp.value); }
      catch (e) { err.textContent = e.message; sp.select(); sp.focus(); }
      finally { busy(openBtn, false); }
    }
    sp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); openIt(); } };
    restoreBox.replaceChildren(
      el('div', { className: 'bk-file' }, icon('lock'),
        el('div', {}, el('strong', { textContent: name }), el('small', { textContent: fileDate(file) }),
          el('div', { className: 'chips' }, el('span', { className: 'chip ok' }, icon('lock'), 'fichier entièrement chiffré'))),
        iconBtn('x', 'Choisir un autre fichier', () => restoreBox.replaceChildren(), 'sm')),
      el('div', { className: 'set-form' }, fieldEl('Phrase de passe de la sauvegarde', sp, 'Le contenu s’affichera une fois le fichier déchiffré.')),
      err, el('div', { className: 'row-end' }, openBtn));
    sp.focus();
  }
  /* Restauration : chaque serveur du fichier avec son état face à l'installation actuelle (même adresse, port et
     utilisateur = déjà présent). Nouveaux cochés d'office ; déjà présents décochés (cocher = mettre à jour).
     « Remplacer tous mes serveurs » reste possible, rangé en option avancée. Aperçu chiffré avant de valider. */
  const sameTargetUi = (a, b) => String(a.address).toLowerCase() === String(b.address).toLowerCase() && +a.port === +b.port && a.username === b.username;
  const DIFF_FIELDS = [['name', 'nom'], ['group', 'groupe'], ['fp', 'empreinte'], ['open', 'ouverture'], ['look', 'apparence']];
  function diffOf(cur, x) {
    const v = (o, k) => k === 'look' ? JSON.stringify(o.look || null) : k === 'group' ? (o.group || '') : k === 'fp' ? (o.fp || '') : (o[k] ?? '');
    return DIFF_FIELDS.filter(([k]) => !(k === 'fp' && (!x.fp || !cur.fp)) && v(cur, k) !== v(x, k)).map(([, label]) => label);
  }
  function showRestore(file, name, knownPass = '') {
    const hs = Array.isArray(file.hosts) ? file.hosts : null, st = file.settings && typeof file.settings === 'object' ? file.settings : null;
    const nt = file.notify && typeof file.notify === 'object' ? file.notify : null;
    const summary = el('div', { className: 'bk-file' }, icon(knownPass ? 'lock' : 'file'),
      el('div', {}, el('strong', { textContent: name }), el('small', { textContent: fileDate(file) }),
        el('div', { className: 'chips' },
          hs && el('span', { className: 'chip' }, icon('server'), plural(hs.length, 'serveur')),
          hs && el('span', { className: 'chip' + (file.secrets ? ' ok' : '') }, icon(file.secrets ? 'lock' : 'info'), file.secrets ? 'identifiants chiffrés' : 'sans identifiants'),
          st && el('span', { className: 'chip' }, icon('palette'), 'réglages'),
          nt && el('span', { className: 'chip' }, icon('bell'), 'notifications'),
          knownPass && el('span', { className: 'chip ok' }, icon('lock'), 'fichier chiffré, ouvert'))),
      iconBtn('x', 'Choisir un autre fichier', () => restoreBox.replaceChildren(), 'sm'));

    // État de chaque serveur du fichier
    const items = (hs || []).map((x, i) => {
      const cur = hosts.find(h => sameTargetUi(h, x)), diff = cur ? diffOf(cur, x) : [];
      return { i, x, cur, state: !cur ? 'new' : diff.length ? 'diff' : 'same', diff };
    });
    const ORDER = { new: 0, diff: 1, same: 2 };
    items.sort((a, b) => ORDER[a.state] - ORDER[b.state] || String(a.x.name).localeCompare(String(b.x.name), 'fr', { numeric: true }));
    const sel = new Set(items.filter(it => it.state === 'new').map(it => it.i));
    const replaceBox = el('input', { type: 'checkbox' });
    const rsCount = el('span', { className: 'hp-count' });
    const rsAll = el('button', { type: 'button', className: 'link', textContent: 'Tout', onclick: () => { items.forEach(it => sel.add(it.i)); paintList(); sync(); } });
    const rsNone = el('button', { type: 'button', className: 'link', textContent: 'Aucun', onclick: () => { sel.clear(); paintList(); sync(); } });
    const rsList = el('div', { className: 'rs-list' });
    const counts = { new: 0, diff: 0, same: 0 }; items.forEach(it => counts[it.state]++);
    const legend = [counts.new && `${counts.new} nouveau${counts.new > 1 ? 'x' : ''}`, counts.diff && `${counts.diff} différent${counts.diff > 1 ? 's' : ''}`,
      counts.same && `${counts.same} identique${counts.same > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
    const hostsCard = hs && hs.length ? el('div', { className: 'hp rs' },
      el('div', { className: 'hp-head' }, el('strong', { className: 'rs-title', textContent: 'Serveurs du fichier' }), el('small', { className: 'rs-legend', textContent: legend }),
        el('span', { className: 'hp-acts' }, rsCount, rsAll, rsNone)), rsList) : null;
    const STATE = { new: ['Nouveau', 'ok'], diff: ['Différent', 'warn'], same: ['Identique', ''] };
    function paintList() {
      const replacing = replaceBox.checked;
      rsList.replaceChildren(...items.map(it => {
        const cb = el('input', { type: 'checkbox', checked: sel.has(it.i), 'aria-label': 'Restaurer ' + it.x.name });
        cb.onchange = () => { cb.checked ? sel.add(it.i) : sel.delete(it.i); paintList(); sync(); };
        const [label, tone] = replacing ? ['Remplacé', ''] : STATE[it.state];
        const what = replacing ? '' : it.state === 'diff' ? 'Change : ' + it.diff.join(', ') : it.state === 'same' ? 'Déjà présent, rien ne change' + (file.secrets ? ' (identifiants : ceux du fichier si coché)' : '')
          : it.x.group ? 'Groupe ' + it.x.group : '';
        const action = !sel.has(it.i) ? 'ignoré' : replacing || it.state === 'new' ? 'ajouté' : 'mis à jour';
        return el('label', { className: 'rs-row' + (sel.has(it.i) ? ' on' : '') }, cb, avatar({ ...it.x, id: 'bk-' + it.i, group: it.x.group || '' }, 'av mini'),
          el('span', { className: 'rs-main' }, el('strong', { textContent: it.x.name }),
            el('small', { textContent: `${it.x.username}@${it.x.address}${+it.x.port === 22 ? '' : ':' + it.x.port}` + (what ? ' · ' + what : '') })),
          el('span', { className: 'rs-state ' + tone, textContent: label }), el('span', { className: 'rs-act', textContent: action }));
      }));
      const n = sel.size;
      rsCount.textContent = `${n} sur ${items.length}`;
      rsAll.hidden = n === items.length; rsNone.hidden = !n;
    }
    const rSettings = st && checkRow('Réglages', 'Couleur du thème, ambiance, halos de lumière, ouverture au clic, groupes et leur style, durées des sessions, commandes enregistrées');
    // Notifications : remplacent celles d'ici. Sans jeton ni mot de passe dans le fichier, ils seront à ressaisir (sauf mêmes adresses).
    const ntWhat = nt && [nt.gotify?.url && 'Gotify (' + String(nt.gotify.url).replace(/^https?:\/\//, '').replace(/\/.*$/, '') + ')',
      nt.email?.host && (Array.isArray(nt.email.to) && nt.email.to.length ? 'e-mail vers ' + nt.email.to.join(', ') : 'e-mail')].filter(Boolean).join(' · ');
    const rNotify = nt && checkRow('Notifications', (ntWhat || 'Évènements choisis') + ' · remplacent les réglages d’ici'
      + (file.notifySecrets ? '' : '. Jeton Gotify et mot de passe e-mail absents du fichier : à ressaisir s’ils changent'));
    const advanced = hs && hs.length ? el('details', { className: 'rs-adv' }, el('summary', { textContent: 'Option avancée' }),
      el('label', { className: 'pick mode danger' }, replaceBox, el('span', {}, el('strong', { textContent: 'Remplacer tous mes serveurs' }),
        el('small', { textContent: hosts.length ? `Les ${plural(hosts.length, 'serveur actuel', 'serveurs actuels')} seront supprimés d’abord, puis seuls les serveurs cochés ajoutés.` : 'Aucun serveur actuel.' })))) : null;
    replaceBox.onchange = () => { if (replaceBox.checked) items.forEach(it => sel.add(it.i)); paintList(); sync(); };
    const preview = el('div', { className: 'rs-preview', 'aria-live': 'polite' });
    const rpass = el('input', { type: 'password', autocomplete: 'off', placeholder: 'Phrase choisie lors de l’export' });
    rpass.value = knownPass;
    const rpassBox = el('div', { className: 'set-form' }, fieldEl('Phrase de passe de la sauvegarde', rpass, 'Pour déchiffrer les identifiants des serveurs.'));
    const err = el('p', { className: 'error', role: 'alert' });
    const go = button('upload', 'Restaurer', restore, 'primary');
    function plan() {
      const replacing = replaceBox.checked, chosen = items.filter(it => sel.has(it.i));
      const add = replacing ? chosen.length : chosen.filter(it => it.state === 'new').length;
      return { replacing, add, update: replacing ? 0 : chosen.length - add, skip: items.length - chosen.length, removed: replacing ? hosts.length : 0, any: chosen.length > 0 };
    }
    function sync() {
      const p = plan(), set = !!rSettings?.input.checked, nset = !!rNotify?.input.checked;
      rpassBox.hidden = !((p.any && file.secrets) || (nset && file.notifySecrets)) || !!knownPass;   // phrase déjà donnée pour ouvrir le fichier
      go.disabled = !p.any && !set && !nset;
      go.className = 'btn ' + (p.replacing && p.removed ? 'danger' : 'primary');
      const parts = [p.removed && `${plural(p.removed, 'serveur actuel supprimé', 'serveurs actuels supprimés')}`, p.add && `${plural(p.add, 'ajouté', 'ajoutés')}`,
        p.update && `${plural(p.update, 'mis à jour', 'mis à jour')}`, p.skip && `${plural(p.skip, 'ignoré', 'ignorés')}`, set && 'réglages restaurés', nset && 'notifications restaurées'].filter(Boolean);
      const noCreds = p.any && !file.secrets && (p.replacing ? (p.removed ? ' Ce fichier ne contient aucun identifiant : mots de passe et clés seront à ressaisir pour chaque serveur.' : ' Ce fichier ne contient aucun identifiant : il faudra les saisir pour chaque serveur ajouté.')
        : p.add ? ' Ce fichier ne contient aucun identifiant : il faudra les saisir pour les serveurs ajoutés (ceux mis à jour gardent les leurs).' : '');
      preview.replaceChildren(icon(p.replacing && p.removed ? 'alert' : 'info'), el('span', { textContent: (parts.length ? 'Résultat : ' + parts.join(' · ') : 'Rien de coché : cochez au moins un serveur, les réglages ou les notifications.') + (noCreds || '') }));
      preview.className = 'rs-preview' + (p.replacing && p.removed ? ' danger' : '');
      err.textContent = '';
    }
    if (rSettings) rSettings.input.onchange = sync;
    if (rNotify) rNotify.input.onchange = sync;
    async function restore() {
      const p = plan(), what = { hosts: p.any, settings: !!rSettings?.input.checked, notify: !!rNotify?.input.checked };
      const needPass = (what.hosts && file.secrets) || (what.notify && file.notifySecrets);
      if (needPass && !rpass.value) { err.textContent = 'Saisissez la phrase de passe de la sauvegarde.'; return rpass.focus(); }
      const replacing = what.hosts && p.replacing && hosts.length;
      const r = await confirmIdentity({ title: 'Restaurer la sauvegarde', ok: replacing ? 'Remplacer et restaurer' : 'Restaurer', danger: !!replacing, totp: acct.totp,
        detail: replacing ? `Vos ${plural(hosts.length, 'serveur actuel', 'serveurs actuels')} seront supprimés puis remplacés par les serveurs cochés.` : 'Confirmez votre identité pour restaurer.' },
        v => api('/api/backup/restore', 'POST', { ...v, file, restore: what, mode: p.replacing ? 'replace' : 'pick', pick: [...sel], ...(needPass && { passphrase: rpass.value }) }));
      if (r instanceof Error) { err.textContent = r.message; if (r.data?.field === 'passphrase') { rpass.value = ''; rpassBox.hidden = false; rpass.focus(); } return; }
      if (!r) return;
      const parts = [];
      if (what.hosts) {
        if (r.removed) parts.push(`${plural(r.removed, 'serveur supprimé', 'serveurs supprimés')}`);
        parts.push(`${plural(r.added, 'serveur ajouté', 'serveurs ajoutés')}`);
        if (r.updated) parts.push(`${plural(r.updated, 'mis à jour', 'mis à jour')}`);
        if (r.skipped) parts.push(`${plural(r.skipped, 'ignoré', 'ignorés')}`);
      }
      if (r.settings) parts.push('réglages restaurés');
      if (r.notify) parts.push('notifications restaurées');
      if (what.settings && st?.theme) applyTheme(st.theme);
      if (what.settings && st?.loginTheme) applyLoginTheme(st.loginTheme);
      if (what.settings && st?.uiMode) applyMode(st.uiMode);
      if (what.settings && st?.densite) applyDensity(st.densite);
      if (what.settings && st?.ambiance) { applyAmbiance(st.ambiance); }
      if (what.settings && st?.transparence !== undefined) applyGlass(st.transparence);
      if (what.settings && st?.transparenceConnexion !== undefined) applyLoginGlass(st.transparenceConnexion);
      if (what.settings && st?.animation) applyFx(st.animation);
      if (what.settings && st?.loginAnimation) applyLoginFx(st.loginAnimation);
      if (what.settings && (st?.appName !== undefined || st?.subtitle !== undefined)) applyBrand({ appName: st.appName || '', subtitle: st.subtitle || '' });
      if (what.settings && (st?.fondSombre !== undefined || st?.fondFlou !== undefined)) applyFond({ ...(st.fondSombre !== undefined && { sombre: st.fondSombre }), ...(st.fondFlou !== undefined && { flou: st.fondFlou }) });
      if (what.settings && (st?.loginFondSombre !== undefined || st?.loginFondFlou !== undefined)) applyLoginFond({ ...(st.loginFondSombre !== undefined && { sombre: st.loginFondSombre }), ...(st.loginFondFlou !== undefined && { flou: st.loginFondFlou }) });
      toast(parts.join(' · '), 'ok');
      if (r.appKeyKept) toast(`${plural(r.appKeyKept, 'serveur restauré utilise', 'serveurs restaurés utilisent')} la clé CometSSH d’une autre installation : installez-y celle d’ici (« Modifier » › Clé CometSSH).`, 'info');
      if (r.notifyMissing?.length) toast(`À ressaisir dans Paramètres › Notifications : ${r.notifyMissing.map(k => k === 'token' ? 'le jeton Gotify' : k === 'discordUrl' ? 'l’URL du webhook Discord' : 'le mot de passe du compte d’envoi des e-mails').join(' et ')}. En attendant, ${r.notifyMissing.length > 1 ? 'ces alertes ne partent pas' : 'ces alertes-là ne partent pas'}.`, 'info', { sticky: true });
      if (r.incomplete) toast(`${plural(r.incomplete, 'serveur', 'serveurs')} sans identifiants : ouvrez « Modifier » pour saisir mot de passe ou clé.`, 'info');
      // Clé CometSSH reprise du fichier (F2 de l'audit) : son empreinte, à reconnaître. Si elle n'est pas la vôtre, régénérez-la.
      if (r.appKeyImported) toast(`Clé CometSSH reprise du fichier, empreinte ${r.appKeyImported}. Si vous ne reconnaissez pas ce fichier, remplacez-la (Paramètres › Connexions › Clé CometSSH).`, 'info', { sticky: true });
      await (onDone ? onDone(r) : load().catch(() => {}));
      restoreBox.replaceChildren(el('div', { className: 'note ok' }, icon('check'), el('span', { textContent: 'Restauration terminée : ' + parts.join(', ') + '.' })));
    }
    const empty = hs && !hs.length && el('p', { className: 'help', textContent: 'Aucun serveur dans ce fichier.' });
    restoreBox.replaceChildren(summary, hostsCard || empty || '', rSettings?.row || '', rNotify?.row || '', advanced || '', preview, rpassBox, err, el('div', { className: 'row-end' }, go));
    paintList(); sync();
  }
  // En HTTP (hors NAS lui-même), la phrase de passe et le mot de passe passent en clair : on le dit, sans bloquer.
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const httpNote = location.protocol === 'http:' && !local
    ? el('div', { className: 'note warn' }, icon('alert'), el('span', { textContent: 'Connexion non chiffrée (HTTP) : la phrase de passe passera en clair. À faire chez vous ou par VPN, pas sur un réseau partagé. Nous vous conseillons de le faire en HTTPS, quelle que soit la situation.' })) : '';
  // Fichier déjà lu (sauvegarde automatique téléchargée depuis le serveur) : même parcours qu'un fichier choisi.
  const openFile = (file, name) => file.sealed ? showSealed(file, name) : showRestore(file, name);
  return { drop, picker, restoreBox, httpNote, openFile };
}

function renderBackup(body) {
  /* Export */
  const n = hosts.length;
  const cHosts = checkRow('Serveurs', n ? 'Nom, groupe, adresse, port, utilisateur, empreinte, apparence' : 'Aucun serveur pour l’instant', n > 0);
  const hostSel = n > 1 ? hostPicker(hosts, () => syncExport()) : null;
  // Cochée d'office : chiffrés avec la phrase de passe, ils ne risquent rien ; sans eux, une restauration oblige à tout ressaisir.
  const cSecrets = checkRow('Avec leurs identifiants', 'Mots de passe et clés SSH, chiffrés avec la phrase de passe', n > 0);
  const noCredsNote = el('div', { className: 'note warn', hidden: true }, icon('alert'), el('span', { textContent: 'Sans les identifiants, le fichier ne contiendra aucun mot de passe ni clé SSH : après une restauration, il faudra les ressaisir pour chaque serveur.' }));
  const cSettings = checkRow('Réglages', 'Couleur du thème, ambiance, halos de lumière, ouverture au clic, groupes et leur style, durées des sessions, commandes enregistrées');
  const nd = typeof notifyData === 'object' && notifyData, hasNotify = !!nd && !!(nd.enabled || nd.url || nd.email?.enabled || nd.email?.host);
  const cNotify = checkRow('Notifications', hasNotify ? 'Gotify et e-mail : adresses, destinataires, évènements choisis. Jeton et mot de passe seulement avec une phrase de passe, chiffrés avec elle' : 'Aucune notification réglée', hasNotify);
  cNotify.input.disabled = !hasNotify; cNotify.row.classList.toggle('off', !hasNotify);
  const noNotifySecretsNote = el('div', { className: 'note warn', hidden: true }, icon('alert'), el('span', { textContent: 'Sans phrase de passe, le jeton Gotify et le mot de passe e-mail ne seront pas dans le fichier : il faudra les ressaisir après une restauration.' }));
  const cSeal = checkRow('Chiffrer tout le fichier', 'Recommandé : adresses, utilisateurs et réglages compris, le fichier entier devient illisible sans la phrase de passe', true);
  cSecrets.row.classList.add('sub');
  const phrase = phraseFields({ min: 10 }), pass = phrase.pass;   // jauge de solidité et générateur : public/js/18-phrase.js
  const passLoss = el('p', { className: 'bk-loss' });
  const passBox = el('div', { className: 'set-form', hidden: true },
    phrase.box,
    el('div', { className: 'note warn bk-keep' }, icon('key'), el('div', {},
      el('strong', { textContent: 'Gardez bien cette phrase de passe' }),
      el('p', { textContent: 'Retenez-la, ou rangez-la dans un endroit sûr : un gestionnaire de mots de passe, ou une feuille gardée à l’abri. Elle n’est enregistrée nulle part, ni dans CometSSH ni dans le fichier : personne ne pourra la retrouver pour vous.' }),
      passLoss)));
  const expErr = el('p', { className: 'error', role: 'alert' });
  const expBtn = button('download', 'Télécharger la sauvegarde', exportBackup, 'primary');
  function syncExport() {
    const withHosts = cHosts.input.checked && (!hostSel || hostSel.selected().length > 0);
    if (hostSel) hostSel.hidden = !cHosts.input.checked;
    cSecrets.input.disabled = !withHosts; cSecrets.row.classList.toggle('off', !withHosts);
    const secrets = withHosts && cSecrets.input.checked, sealed = cSeal.input.checked;
    passBox.hidden = !(secrets || sealed);
    noCredsNote.hidden = !(withHosts && !cSecrets.input.checked);
    noNotifySecretsNote.hidden = !(cNotify.input.checked && !(secrets || sealed));
    passLoss.textContent = sealed ? 'Sans elle, ce fichier ne pourra jamais être restauré : tout son contenu est chiffré.'
      : 'Sans elle, les identifiants de ce fichier ne pourront pas être restaurés ; le reste de la sauvegarde restera utilisable.';
    expBtn.disabled = !withHosts && !cSettings.input.checked && !cNotify.input.checked;
    expErr.textContent = '';
  }
  for (const c of [cHosts, cSecrets, cSettings, cNotify, cSeal]) c.input.onchange = syncExport;
  async function exportBackup() {
    const ids = hostSel ? hostSel.selected() : null, withHosts = cHosts.input.checked && (!ids || ids.length > 0);
    const include = { hosts: withHosts, secrets: withHosts && cSecrets.input.checked, settings: cSettings.input.checked, notify: cNotify.input.checked,
      ...(withHosts && ids && ids.length < n && { hostIds: ids }) };
    const sealAll = cSeal.input.checked, needPass = include.secrets || sealAll;
    if (needPass) {
      const bad = phrase.check();
      if (bad) { expErr.textContent = bad; return (/correspondent/.test(bad) ? phrase.pass2 : pass).focus(); }
    }
    const r = await confirmIdentity({ title: 'Exporter une sauvegarde', ok: 'Exporter', totp: acct.totp,
      detail: sealAll ? 'Le fichier sera entièrement chiffré avec votre phrase de passe.' : include.secrets ? 'Le fichier contiendra vos identifiants SSH, chiffrés avec votre phrase de passe.' : 'Confirmez votre identité pour télécharger la sauvegarde.' },
      v => api('/api/backup/export', 'POST', { ...v, include, ...(sealAll && { encryptAll: true }), ...(needPass && { passphrase: pass.value }) }));
    if (r instanceof Error) { expErr.textContent = r.message; return; }
    if (!r) return;
    const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(r, null, 2) + '\n'], { type: 'application/json' })), download: `cometssh-sauvegarde-${localDate()}.json` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    phrase.clear();
    toast(sealAll ? 'Sauvegarde chiffrée téléchargée' : 'Sauvegarde téléchargée', 'ok');
  }
  if (hostSel) hostSel.paint(); else syncExport();

  const { drop, picker, restoreBox, httpNote, openFile } = restorePanel();
  // Restaurer un fichier de la sauvegarde automatique : chargé dans le panneau Restaurer, qui s'affiche.
  const restoreAuto = (file, name) => { openFile(file, name); restoreBox.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' }); };

  body.append(
    autoBackupGroup(restoreAuto),
    group('Exporter', 'Téléchargez un fichier pour garder une copie, ou passer vos serveurs sur une autre installation de CometSSH.',
      cHosts.row, hostSel || '', cSecrets.row, noCredsNote, cSettings.row, cNotify.row, noNotifySecretsNote, cSeal.row, passBox,
      el('div', { className: 'note' }, icon('info'), el('span', { textContent: 'Le compte administrateur (mot de passe, double authentification) n’est jamais inclus.' })),
      expErr, el('div', { className: 'row-end' }, expBtn)),
    group('Restaurer', 'Choisissez ce que vous voulez reprendre d’une sauvegarde.', httpNote, drop, picker, restoreBox));
}

/* ---------- Serveurs : apparence dans la liste ---------- */
// Panneau déplié sous la ligne d'un serveur : lettres ou icône, couleur. Chaque choix s'enregistre aussitôt.
function lookEditor(h, saved) {
  let draft = { ...h.look }, timer = 0, lastIcon = draft.icon || 'server';
  // Aperçus : en grand, dans la liste de gauche, dans un onglet.
  const slots = { big: el('span'), row: el('span'), tab: el('span') };
  const prev = el('div', { className: 'lk-prev' }, slots.big,
    el('div', { className: 'lk-shows' },
      el('div', { className: 'lk-show' }, el('span', { className: 'lk-cap', textContent: 'Dans la liste' }),
        el('div', { className: 'lk-row' }, slots.row,
          el('span', { className: 'hl' }, el('strong', { textContent: h.name }), el('small', {}, authBadge(h), el('span', { textContent: sub(h) }))))),
      el('div', { className: 'lk-show' }, el('span', { className: 'lk-cap', textContent: 'Dans un onglet' }),
        el('div', { className: 'lk-tab' }, slots.tab, el('span', { textContent: h.name })))));
  const textIn = el('input', { type: 'text', maxLength: 2, placeholder: initials(h.name), value: draft.text || '', autocomplete: 'off', spellcheck: false,
    'aria-label': 'Lettres affichées' });
  const textErr = el('span', { className: 'lk-err', hidden: true, textContent: 'Lettres ou chiffres uniquement' });
  const textBox = el('div', { className: 'lk-text' }, textIn,
    el('p', { className: 'help', textContent: 'Une ou deux lettres ou chiffres. Laissez vide pour les initiales du nom.' }), textErr);
  const iconBox = el('div', { className: 'lk-icons' });
  const swatches = el('div', { className: 'lk-sw', role: 'radiogroup', 'aria-label': 'Couleur' });
  const modeSeg = el('div', { className: 'seg lk-mode', role: 'radiogroup', 'aria-label': 'Style' });
  const look = () => lookOf({ ...h, look: draft });

  function paint() {
    const L = look(), mode = draft.icon ? 'icon' : 'text';
    for (const [k, cls] of [['big', 'av xl'], ['row', 'av'], ['tab', 'av mini']]) {
      const a = avatar(h, cls, L); delete a.dataset.av;
      if (k === 'row') a.append(el('span', { className: 'dot' }));
      slots[k].replaceWith(slots[k] = a);
    }
    for (const b of modeSeg.children) b.setAttribute('aria-checked', b.dataset.v === mode), b.setAttribute('aria-pressed', b.dataset.v === mode);
    textBox.hidden = mode !== 'text'; iconBox.hidden = mode !== 'icon';
    for (const b of iconBox.querySelectorAll('.lk-ic')) b.setAttribute('aria-checked', b.dataset.v === draft.icon);
    for (const b of swatches.children) b.setAttribute('aria-checked', (b.dataset.v || null) === (draft.color || null));
    iconBox.style.setProperty('--h', L.hue); iconBox.style.setProperty('--s', L.sat);
  }
  function commit(now) {
    clearTimeout(timer);
    paint();
    const send = () => {
      const body = { ...(draft.icon && { icon: draft.icon }), ...(draft.text && !draft.icon && { text: draft.text }), ...(draft.color && { color: draft.color }) };
      saved(api(`/api/hosts/${encodeURIComponent(h.id)}/look`, 'PUT', { look: Object.keys(body).length ? body : null }).then(r => {
        if (r.look) h.look = r.look; else delete h.look;
        render(); refreshAvatars(h);
        document.querySelector(`.lk-pick[data-host="${h.id}"]`)?.classList.toggle('custom', !!h.look);
        return true;
      }, err => { toast(err.message, 'error'); return false; }));
    };
    if (now) send(); else timer = setTimeout(send, 350);
  }
  for (const [v, label, ico] of [['text', 'Lettres', 'edit'], ['icon', 'Icône', 'star']]) {
    const b = el('button', { type: 'button', onclick: () => {
      if (v === 'icon') draft.icon = lastIcon; else { if (draft.icon) lastIcon = draft.icon; delete draft.icon; }
      commit(true);
    } }, icon(ico), label);
    b.dataset.v = v; b.setAttribute('role', 'radio');
    modeSeg.append(b);
  }
  textIn.oninput = () => {
    const t = textIn.value.trim(), ok = /^[\p{L}\p{N}]{0,2}$/u.test(t);
    textErr.hidden = ok; textIn.classList.toggle('bad', !ok);
    if (!ok) return;
    if (t) draft.text = t.toUpperCase(); else delete draft.text;
    commit();
  };
  for (const [title, ids] of LOOK_GROUPS) {
    iconBox.append(el('div', { className: 'lk-gt', textContent: title }), el('div', { className: 'lk-grid', role: 'radiogroup', 'aria-label': title }, ...ids.map(id => {
      const b = el('button', { type: 'button', className: 'lk-ic', title: LOOK_NAMES[id], onclick: () => { draft.icon = lastIcon = id; commit(true); } }, icon(id));
      b.dataset.v = id; b.setAttribute('role', 'radio'); b.setAttribute('aria-label', LOOK_NAMES[id]);
      return b;
    })));
  }
  const auto = hueOf(h.name);
  for (const [v, label, hue, sat] of [[null, 'Automatique (tirée du nom)', auto, 1], ...LOOK.colors]) {
    const b = el('button', { type: 'button', className: 'sw' + (v ? '' : ' auto'), title: label, onclick: () => { if (v) draft.color = v; else delete draft.color; commit(true); } },
      v ? null : el('span', { textContent: 'A' }));
    b.style.setProperty('--h', hue); b.style.setProperty('--s', sat);
    if (v) b.dataset.v = v;
    b.setAttribute('role', 'radio'); b.setAttribute('aria-label', label);
    swatches.append(b);
  }
  const reset = button('refresh', 'Par défaut', () => { draft = {}; textIn.value = ''; textErr.hidden = true; textIn.classList.remove('bad'); commit(true); }, 'ghost sm');
  reset.title = 'Revenir aux initiales et à la couleur automatique';
  const box = el('div', { className: 'lk' },
    el('div', { className: 'lk-head' }, prev),
    el('div', { className: 'lk-sec' }, el('span', { className: 'lk-lbl', textContent: 'Style' }), el('div', { className: 'lk-line' }, modeSeg, reset)),
    textBox, iconBox,
    el('div', { className: 'lk-sec' }, el('span', { className: 'lk-lbl', textContent: 'Couleur' }), swatches));
  paint();
  return box;
}

// Paramètres › Apparence : la liste des serveurs à gauche, l'éditeur du serveur choisi à droite.
function lookStudio(saved) {
  if (!hosts.length) return el('p', { className: 'help', textContent: 'Ajoutez un serveur : vous pourrez ensuite choisir son icône et sa couleur ici.' });
  const list = el('div', { className: 'lk-list', role: 'listbox', 'aria-label': 'Serveur à personnaliser' }), pane = el('div', { className: 'lk-pane' });
  const sorted = [...hosts].sort((a, b) => byGroup(a, b));
  let lastGroup = null;
  const picks = [];
  function choose(h, focus) {
    for (const p of picks) { const on = p.dataset.host === h.id; p.setAttribute('aria-selected', on); p.tabIndex = on ? 0 : -1; if (on && focus) p.focus(); }
    pane.replaceChildren(lookEditor(h, saved));
  }
  for (const h of sorted) {
    if (h.group !== lastGroup && sorted.some(x => x.group)) list.append(el('div', { className: 'lk-lgt', textContent: h.group || 'Sans groupe' }));
    lastGroup = h.group;
    const p = el('button', { type: 'button', className: 'lk-pick' + (h.look ? ' custom' : ''), role: 'option', onclick: () => choose(h) },
      avatar(h), el('span', { className: 'hl' }, el('strong', { textContent: h.name }), el('small', { textContent: h.address })));
    p.dataset.host = h.id; p.title = h.look ? 'Apparence personnalisée' : 'Apparence par défaut';
    picks.push(p); list.append(p);
  }
  list.onkeydown = e => {
    const i = picks.indexOf(document.activeElement), d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (i < 0 || !d) return;
    e.preventDefault();
    const n = picks[(i + d + picks.length) % picks.length];
    choose(hosts.find(h => h.id === n.dataset.host), true);
  };
  const first = hosts.find(h => h.id === lookTarget) || sorted[0];
  lookTarget = null;
  choose(first);
  return el('div', { className: 'lk-studio' }, list, pane);
}

/* ---------- Cet appareil : application installée, mémoire du navigateur ---------- */
function renderDevice(body) {
  const clear = button('x', 'Effacer de cet appareil', () => {
    const keep = { theme: currentTheme(), mode: uiMode, density: currentDensity(), glow: glowNow(), ambiance: currentAmbiance(), glass: glassNow(), loginGlass: loginGlassNow(), anim: fxChoice };
    store.clear(keep);   // la page de connexion garde sa couleur et son mode
    toast('Effacé de cet appareil : vos réglages sur le serveur ne changent pas', 'ok');
  });
  body.append(appGroup(),
    group('Mémorisé sur cet appareil', 'Quelques préférences d’affichage, pour que CometSSH se rouvre comme vous l’avez laissé. Aucun mot de passe, aucune clé, aucun contenu de fichier.',
      el('ul', { className: 'bullets' },
        el('li', { textContent: 'La couleur choisie, pour que la page de connexion s’affiche dans la bonne teinte' }),
        el('li', { textContent: 'Les groupes repliés dans la liste, et les serveurs récents de la palette (Ctrl K)' }),
        el('li', { textContent: 'Le retour à la ligne de l’éditeur, et le choix des animations' }),
        el('li', { textContent: 'Si vous avez choisi de rouvrir les onglets : leurs noms et les dossiers ou fichiers ouverts (leur chemin, pas leur contenu). Ils restent après la déconnexion, c’est le principe ; le bouton ci-dessous les oublie' })),
      el('div', { className: 'note' }, icon('info'), el('span', { textContent: 'Le bouton ci-dessous oublie ces petits détails sur cet appareil uniquement. C’est utile surtout si vous vous êtes connecté sur un ordinateur qui n’est pas le vôtre (travail, famille, ami). Vos réglages enregistrés sur le serveur ne sont pas touchés.' })),
      el('div', { className: 'row-end' }, clear)));
}

/* ---------- Serveurs : ce qu'ouvre un clic ---------- */
const OPEN_OPTS = [['term', 'Terminal'], ['files', 'Fichiers'], ['both', 'Les deux'], ['split', 'Côte à côte']];
function renderMachines(body, saved) {
  const rows = el('div', { className: 'set-hosts' });
  const general = choice('Par défaut', 'Pour tous les serveurs qui suivent le réglage général. « Les deux » ouvre un terminal et l’explorateur en onglets ; « Côte à côte » les affiche ensemble.',
    OPEN_OPTS, openDefault, v => saved(api('/api/settings', 'PUT', { openDefault: v }).then(r => { openDefault = r.openDefault; fill(); render(); return true; },
      err => { toast(err.message, 'error'); return false; })));
  function fill() {
    if (!hosts.length) return rows.replaceChildren(el('p', { className: 'help', textContent: 'Aucun serveur pour l’instant.' }));
    rows.replaceChildren(...[...hosts].sort((a, b) => byGroup(a, b)).map(h => {
      const sel = el('select', { className: 'set-select', 'aria-label': 'Au clic sur ' + h.name },
        el('option', { value: '', textContent: `Réglage général (${OPEN_LABELS[openDefault].toLowerCase()})` }),
        ...OPEN_OPTS.map(([v]) => el('option', { value: v, textContent: OPEN_LABELS[v] })));
      sel.value = h.open || '';
      sel.onchange = () => saved(api(`/api/hosts/${encodeURIComponent(h.id)}/open`, 'PUT', { open: sel.value || null })
        .then(r => { Object.assign(h, { open: r.open }); if (!r.open) delete h.open; row.classList.toggle('own', !!r.open); render(); return true; },
          err => { toast(err.message, 'error'); sel.value = h.open || ''; return false; }));
      const row = el('div', { className: 'set-host' + (h.open ? ' own' : '') }, avatar(h, 'av md'),
        el('span', { className: 'hl' }, el('strong', { textContent: h.name }), el('small', { textContent: sub(h) + (h.group ? ' · ' + h.group : '') })),
        sel);
      return row;
    }));
  }
  fill();
  const leaveSeg = choice('En quittant CometSSH', 'Garder 2 minutes : après un rechargement, la veille du téléphone ou une coupure réseau, les terminaux reprennent où ils en étaient. Tout fermer : terminaux et connexions SFTP coupés quelques secondes après la fermeture de l’application (un rechargement n’est pas une fermeture).', [['keep', 'Garder 2 minutes'], ['close', 'Tout fermer']], leaveMode,
    v => saved(api('/api/settings', 'PUT', { leave: v }).then(r => { leaveMode = r.leave; return true; }, err => { toast(err.message, 'error'); return false; })));
  const reopenSeg = choice('À l’ouverture suivante', 'Comme je l’ai laissé : serveurs, terminaux (dans leur dossier), explorateurs et fichiers ouverts reviennent tels quels, même après une déconnexion. Mémorisé sur cet appareil.', [['fresh', 'Repartir de zéro'], ['reopen', 'Comme je l’ai laissé']], reopenTabs ? 'reopen' : 'fresh',
    v => saved(api('/api/settings', 'PUT', { reopen: v === 'reopen' }).then(r => {
      reopenTabs = r.reopen;
      if (reopenTabs) writeLayout(); else forgetKeptLayout();
      return true;
    }, err => { toast(err.message, 'error'); return false; })));
  body.append(
    appKeyGroup(),
    group('Quitter et revenir', 'Ce que deviennent vos connexions quand vous fermez CometSSH, et ce qui se rouvre ensuite. Se déconnecter ferme toujours tout aussitôt.', leaveSeg, reopenSeg),
    group('Au clic sur un serveur', 'Ce qui s’ouvre quand on clique sur un serveur dans la liste. Le menu « ⋯ » permet toujours d’ouvrir l’un ou l’autre.', general),
    group('Serveur par serveur', 'Pour qu’un serveur fasse autrement que le réglage général : par exemple, toujours les fichiers pour un NAS de stockage.', rows,
      el('div', { className: 'note' }, icon('paint'), el('span', { textContent: 'Groupes, icône, lettres et couleur de chaque serveur : ' }),
        el('button', { type: 'button', className: 'link', textContent: 'Organisation', onclick: () => showSection('groups') }))));
}

/* Clé SSH de CometSSH : sa partie publique, la commande qui l'installe sur un serveur, et son remplacement. */
function appKeyGroup() {
  const box = el('div', { className: 'ak-set' }, el('p', { className: 'help', textContent: 'Chargement…' }));
  async function fill(fresh) {
    let k;
    try { k = await loadAppKey(fresh); } catch (err) { return box.replaceChildren(el('div', { className: 'note error' }, icon('alert'), el('span', { textContent: err.message }))); }
    const date = new Date(k.createdAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    box.replaceChildren(...[
      // Clé créée illisible par la bibliothèque ssh2 (rare), avant que CometSSH ne vérifie chaque clé : à remplacer.
      k.broken && el('div', { className: 'note error' }, icon('alert'), el('span', { textContent: 'Cette clé est illisible (défaut rare de la bibliothèque ssh2) : aucun serveur n’a pu s’y connecter. Remplacez-la, puis lancez la nouvelle commande sur les serveurs qui l’utilisent.' })),
      el('div', { className: 'kv' }, el('span', { textContent: 'Utilisée par' }),
        el('strong', { textContent: k.used ? plural(k.used, 'serveur') : 'aucun serveur pour l’instant' })),
      el('div', { className: 'kv' }, el('span', { textContent: 'Créée le' }), el('strong', { textContent: date })),
      el('div', { className: 'kv ak-fp' }, el('span', { textContent: 'Empreinte' }), el('code', { textContent: k.fingerprint })),
      el('p', { className: 'ak-lead', textContent: 'À coller une fois dans le terminal de chaque serveur, connecté avec l’utilisateur que CometSSH utilisera :' }),
      appKeyCmd(k),
      el('div', { className: 'ak-acts' },
        button('copy', 'Copier la clé publique seule', () => copyText(k.public, 'Clé publique copiée'), 'sm'),
        button('refresh', 'Remplacer la clé…', () => replace(k), k.broken ? 'sm primary' : 'sm ghost')),
    ].filter(Boolean));
  }
  async function replace(k) {
    const detail = k.used
      ? `${plural(k.used, 'serveur l’utilise', 'serveurs l’utilisent')} : ils refuseront CometSSH tant que vous n’y aurez pas lancé la nouvelle commande. Pensez aussi à y effacer l’ancienne ligne « cometssh ». À faire seulement si vous pensez que la clé a fuité.`
      : 'Aucun serveur ne l’utilise encore. Si vous l’aviez déjà installée quelque part, il faudra y lancer la nouvelle commande.';
    const r = await confirmIdentity({ title: 'Remplacer la clé CometSSH ?', detail, ok: 'Remplacer', danger: true, totp: acct?.totp },
      v => api('/api/appkey/regenerate', 'POST', v));
    if (!r || r instanceof Error) return;
    appKeyCache = Promise.resolve(r);
    toast('Nouvelle clé CometSSH créée', 'ok');
    fill(false);
  }
  fill(true);
  return group('Clé SSH de CometSSH', 'Une clé créée et gardée par CometSSH, pour vous connecter sans mot de passe ni clé à copier. Choisissez « Clé CometSSH » en ajoutant ou en modifiant un serveur.', box);
}

// Reverse proxy : réglage TRUST_PROXY et ce qu'il implique pour l'adresse des visiteurs (voir src/net.js).
function proxyRow(p) {
  if (!p) return null;
  // Le libellé décrit cette connexion-ci : un proxy vu mais pas reconnu ne doit jamais s'afficher « reconnu ».
  const label = p.mode === 'all' ? 'Tous (TRUST_PROXY=1)' : p.level !== 'ok' ? 'Non reconnu'
    : p.via ? 'Proxy reconnu' : p.mode === 'list' ? 'Connexion directe' : 'Aucun';
  const hint = p.level !== 'ok' ? null : p.mode === 'none' ? 'CometSSH voit directement l’adresse des visiteurs : rien à régler'
    : p.via ? 'Vous passez par le proxy, reconnu : l’adresse des visiteurs est fiable' : 'Vous n’êtes pas passé par le proxy. Seul un proxy reconnu peut annoncer l’adresse des visiteurs';
  const line = el('div', { className: 'kv net' },
    el('span', {}, el('span', { textContent: 'Reverse proxy' }), hint && el('small', { textContent: hint })),
    el('strong', { className: p.level === 'ok' ? '' : 'low', textContent: label }));
  if (p.level === 'ok') return line;
  return el('div', { className: 'proxy-risk ' + p.level }, line,
    el('div', { className: 'note ' + (p.level === 'bad' ? 'bad' : 'warn') }, icon('alert'), el('span', { textContent: p.text })));
}

/* ---------- Groupes : créer, ordonner, renommer, dossier coloré ou icône, serveurs rangés dedans ---------- */
const GROUP_IDEAS = [
  ['Maison', { kind: 'folder', color: 'bleu' }, 'Dossier bleu'],
  ['Production', { kind: 'folder', color: 'rouge' }, 'Dossier rouge'],
  ['Test', { kind: 'folder', color: 'ambre' }, 'Dossier ambre'],
  ['Clients', { kind: 'folder', color: 'emeraude' }, 'Dossier émeraude'],
  ['Hébergement', { kind: 'icon', icon: 'cloud', color: 'cyan' }, 'Nuage cyan'],
  ['Réseau', { kind: 'icon', icon: 'router', color: 'turquoise' }, 'Routeur turquoise'],
  ['Stockage', { kind: 'icon', icon: 'hdd', color: 'indigo' }, 'NAS indigo'],
  ['Domotique', { kind: 'icon', icon: 'bulb', color: 'ambre' }, 'Ampoule ambre'],
  ['Multimédia', { kind: 'icon', icon: 'film', color: 'violet' }, 'Film violet'],
  ['Sauvegardes', { kind: 'icon', icon: 'archive', color: 'ardoise' }, 'Archive ardoise'],
  ['Labo', { kind: 'icon', icon: 'flask', color: 'mauve' }, 'Fiole mauve'],
  ['Jeux', { kind: 'icon', icon: 'game', color: 'rose' }, 'Manette rose'],
];
let groupTarget = null;
function renderGroups(body, saved) {
  const listBox = el('div', { className: 'gr-list', role: 'listbox', 'aria-label': 'Groupes' }), pane = el('div', { className: 'gr-pane' });
  const ideas = el('div', { className: 'gr-ideas' });
  const count = name => hosts.filter(h => h.group === name).length;
  // Groupes réglés, puis ceux qui ne servent qu'à des serveurs (apparence par défaut, ajoutés à la liste dès qu'on les touche).
  const all = () => [...groupsCfg, ...[...new Set(hosts.map(h => h.group).filter(g => g && !groupCfg(g)))].sort((a, b) => a.localeCompare(b, 'fr')).map(name => ({ name, look: null }))];
  const nextColor = () => { const used = new Set(groupsCfg.map(g => g.look.color)); return (LOOK.colors.find(c => !used.has(c[0])) || LOOK.colors[groupsCfg.length % LOOK.colors.length])[0]; };
  let sel = groupTarget && all().some(g => g.name === groupTarget) ? groupTarget : all()[0]?.name;
  groupTarget = null;

  function push(list, extra = {}, then) {
    return saved(api('/api/groups', 'PUT', { groups: list, ...extra }).then(r => {
      groupsCfg = r.groups;
      for (const nh of r.hosts) { const h = hosts.find(x => x.id === nh.id); if (h) h.group = nh.group; }
      then?.(); render(); paint();
      return true;
    }, err => { toast(err.message, 'error'); paint(); return false; }));
  }
  // La liste à enregistrer, avec ce groupe réglé (ajouté s'il ne l'était pas).
  const withGroup = (name, look) => {
    const list = groupsCfg.map(g => ({ ...g }));
    const g = list.find(x => x.name === name);
    if (g) g.look = look; else list.push({ name, look });
    return list;
  };
  const taken = (name, except) => all().some(g => g.name.toLowerCase() === name.toLowerCase() && g.name !== except);

  function create(name, look) {
    name = name.trim().replace(/\s+/g, ' ');
    if (!name) return;
    if (taken(name)) { sel = all().find(g => g.name.toLowerCase() === name.toLowerCase()).name; paint(); return toast(`Le groupe « ${sel} » existe déjà`, 'error'); }
    push([...groupsCfg, { name, look: look || { kind: 'folder', color: nextColor() } }], {}, () => { sel = name; });
  }

  const newIn = el('input', { type: 'text', maxLength: 100, placeholder: 'Nom du groupe, par exemple « Maison »', autocomplete: 'off', 'aria-label': 'Nom du nouveau groupe' });
  const newForm = el('form', { className: 'gr-new', onsubmit: e => { e.preventDefault(); create(newIn.value); newIn.value = ''; } },
    newIn, button('plus', 'Créer', null, 'sm primary'));
  newForm.querySelector('button').type = 'submit';

  function row(g) {
    const n = count(g.name), cfgIdx = groupsCfg.findIndex(x => x.name === g.name);
    const move = d => {
      const l = groupsCfg.map(x => ({ ...x })), j = cfgIdx + d;
      [l[cfgIdx], l[j]] = [l[j], l[cfgIdx]];
      push(l);
    };
    const r = el('div', { className: 'gr-row', role: 'option', tabIndex: g.name === sel ? 0 : -1, onclick: e => { if (!e.target.closest('.gr-ord')) { sel = g.name; paint(); } } },
      groupBadge(g.name, { look: g.look, cls: 'gb lg', open: g.name === sel }),
      el('span', { className: 'hl' }, el('strong', { textContent: g.name }),
        el('small', { textContent: (n ? plural(n, 'serveur') : 'Vide') + (g.look ? '' : ' · apparence par défaut') })),
      el('span', { className: 'gr-ord' },
        iconBtn('up', 'Monter ' + g.name, () => move(-1), 'sm' + (cfgIdx > 0 ? '' : ' off')),
        iconBtn('down', 'Descendre ' + g.name, () => move(1), 'sm' + (cfgIdx >= 0 && cfgIdx < groupsCfg.length - 1 ? '' : ' off'))));
    r.setAttribute('aria-selected', g.name === sel);
    r.dataset.group = g.name;
    for (const b of r.querySelectorAll('.off')) b.disabled = true;
    return r;
  }

  function editor(g) {
    const look = g.look || { kind: 'folder', color: null };
    const n = count(g.name);
    const preview = el('div', { className: 'gr-prev' },
      groupBadge(g.name, { look: g.look, cls: 'gb xl', open: true }),
      el('div', { className: 'lk-show' }, el('span', { className: 'lk-cap', textContent: 'Dans la liste' }),
        el('div', { className: 'gr-demo' }, icon('chevron'), groupBadge(g.name, { look: g.look, open: true }), el('span', { className: 'gname', textContent: g.name }), el('span', { className: 'n', textContent: n }))));
    // Nom
    const nameIn = el('input', { type: 'text', maxLength: 100, value: g.name, autocomplete: 'off', 'aria-label': 'Nom du groupe' });
    const nameErr = el('span', { className: 'lk-err', hidden: true });
    nameIn.onchange = () => {
      const to = nameIn.value.trim().replace(/\s+/g, ' ');
      nameErr.hidden = true;
      if (!to || to === g.name) { nameIn.value = g.name; return; }
      if (taken(to, g.name)) { nameErr.textContent = 'Un autre groupe porte déjà ce nom'; nameErr.hidden = false; return; }
      const list = withGroup(g.name, g.look || { kind: 'folder', color: nextColor() });
      list.find(x => x.name === g.name).name = to;
      if (collapsed.has(g.name)) { collapsed.delete(g.name); collapsed.add(to); store.set('collapsed', [...collapsed]); }
      push(list, { rename: { from: g.name, to } }, () => { sel = to; });
    };
    nameIn.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); nameIn.blur(); } };
    // Style
    const set = l => push(withGroup(g.name, l));
    const seg = el('div', { className: 'seg lk-mode', role: 'radiogroup', 'aria-label': 'Style du groupe' });
    for (const [v, label, ico] of [['folder', 'Dossier coloré', 'folder'], ['icon', 'Icône', 'star']]) {
      const b = el('button', { type: 'button', onclick: () => {
        if (v === look.kind && g.look) return;
        set(v === 'folder' ? { kind: 'folder', color: look.color || nextColor() } : { kind: 'icon', icon: 'server', ...(look.color && { color: look.color }) });
      } }, icon(ico), label);
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', g.look ? v === look.kind : false);
      seg.append(b);
    }
    // Couleurs : en mode dossier, chaque pastille est un petit dossier de la couleur.
    const folder = look.kind === 'folder';
    const sw = el('div', { className: 'lk-sw' + (folder ? ' gr-fsw' : ''), role: 'radiogroup', 'aria-label': 'Couleur' });
    const colors = folder ? LOOK.colors : [[null, 'Automatique (tirée du nom)', hueOf(g.name), 1], ...LOOK.colors];
    for (const [v, label, hue, sat] of colors) {
      const b = el('button', { type: 'button', className: folder ? 'gr-fc' : 'sw' + (v ? '' : ' auto'), title: label,
        onclick: () => set(folder ? { kind: 'folder', color: v } : { kind: 'icon', icon: look.icon, ...(v && { color: v }) }) },
        folder ? groupBadge(g.name, { look: { kind: 'folder', color: v }, cls: 'gb md' }) : v ? null : el('span', { textContent: 'A' }));
      if (!folder) { b.style.setProperty('--h', hue); b.style.setProperty('--s', sat); }
      b.setAttribute('role', 'radio'); b.setAttribute('aria-label', label);
      b.setAttribute('aria-checked', !!g.look && (look.color || null) === v);
      sw.append(b);
    }
    // Icônes
    const icons = el('div', { className: 'lk-icons' });
    if (!folder) {
      const c = LOOK.colors.find(x => x[0] === look.color);
      icons.style.setProperty('--h', c ? c[2] : hueOf(g.name)); icons.style.setProperty('--s', c ? c[3] : 1);
      for (const [title, ids] of LOOK_GROUPS) icons.append(el('div', { className: 'lk-gt', textContent: title }),
        el('div', { className: 'lk-grid', role: 'radiogroup', 'aria-label': title }, ...ids.map(id => {
          const b = el('button', { type: 'button', className: 'lk-ic', title: LOOK_NAMES[id], onclick: () => set({ kind: 'icon', icon: id, ...(look.color && { color: look.color }) }) }, icon(id));
          b.setAttribute('role', 'radio'); b.setAttribute('aria-label', LOOK_NAMES[id]); b.setAttribute('aria-checked', id === look.icon);
          return b;
        })));
    }
    // Serveurs du groupe
    const chips = el('div', { className: 'gr-hosts' }, ...[...hosts].sort(byGroup).map(h => {
      const on = h.group === g.name;
      const b = el('button', { type: 'button', className: 'gr-chip' + (on ? ' on' : ''), 'aria-pressed': on,
        title: on ? `Retirer ${h.name} du groupe` : h.group ? `Déplacer ${h.name} depuis « ${h.group} »` : `Ranger ${h.name} dans ce groupe`,
        onclick: () => {
          const list = on ? groupsCfg : withGroup(g.name, g.look || { kind: 'folder', color: nextColor() });
          push(list, { assign: { id: h.id, group: on ? '' : g.name } });
        } }, avatar(h, 'av mini'), el('span', { textContent: h.name }), h.group && !on ? el('small', { textContent: h.group }) : null, icon(on ? 'check' : 'plus'));
      return b;
    }));
    const del = button('trash', 'Supprimer le groupe', async () => {
      if (n && !await ask({ title: `Supprimer le groupe « ${g.name} » ?`, detail: `${plural(n, 'serveur')} ${n > 1 ? 'passeront' : 'passera'} dans « Sans groupe ». Aucun serveur n’est supprimé.`, ok: 'Supprimer le groupe', danger: true })) return;
      push(groupsCfg.filter(x => x.name !== g.name), { remove: g.name }, () => { sel = null; });
    }, 'ghost sm danger');
    return el('div', { className: 'lk gr-ed' },
      el('div', { className: 'lk-head' }, preview),
      el('div', { className: 'lk-sec' }, el('span', { className: 'lk-lbl', textContent: 'Nom' }), el('div', { className: 'gr-name' }, nameIn, nameErr)),
      el('div', { className: 'lk-sec' }, el('span', { className: 'lk-lbl', textContent: 'Style' }), el('div', { className: 'lk-line' }, seg)),
      el('div', { className: 'lk-sec' }, el('span', { className: 'lk-lbl', textContent: folder ? 'Couleur du dossier' : 'Couleur' }), sw),
      folder ? null : icons,
      el('div', { className: 'lk-sec' }, el('span', { className: 'lk-lbl', textContent: 'Serveurs' }),
        hosts.length ? chips : el('p', { className: 'help', textContent: 'Ajoutez un serveur pour le ranger ici.' })),
      el('div', { className: 'row-end' }, del));
  }

  function paint() {
    const list = all();
    if (!list.some(g => g.name === sel)) sel = list[0]?.name;
    const had = listBox.contains(document.activeElement);
    listBox.replaceChildren(newForm, ...list.map(row));
    if (had) listBox.querySelector('[aria-selected=true]')?.focus();
    const g = list.find(x => x.name === sel);
    pane.replaceChildren(g ? editor(g) : el('div', { className: 'gr-empty' }, groupBadge('', { look: { kind: 'folder', color: 'bleu' }, cls: 'gb xl', open: true }),
      el('strong', { textContent: 'Aucun groupe pour l’instant' }),
      el('p', { className: 'help', textContent: 'Créez-en un ci-contre, ou partez d’une idée ci-dessous.' })));
    ideas.replaceChildren(...GROUP_IDEAS.map(([name, look, label]) => {
      const exists = taken(name);
      const b = el('button', { type: 'button', className: 'gr-idea' + (exists ? ' done' : ''), disabled: exists,
        title: exists ? 'Ce groupe existe déjà' : `Créer « ${name} » (${label.toLowerCase()})`, onclick: () => create(name, look) },
        groupBadge(name, { look, cls: 'gb md' }), el('span', { className: 'hl' }, el('strong', { textContent: name }), el('small', { textContent: exists ? 'Déjà créé' : label })),
        icon(exists ? 'check' : 'plus'));
      return b;
    }));
  }
  listBox.onkeydown = e => {
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!d || !e.target.classList.contains('gr-row')) return;
    e.preventDefault();
    const list = all(), i = list.findIndex(g => g.name === sel);
    sel = list[(i + d + list.length) % list.length].name; paint();
    listBox.querySelector('[aria-selected=true]').focus();
  };
  paint();
  body.append(
    el('div', { className: 'set-group gr-group' },
      el('div', { className: 'set-row-head' }, el('h3', { textContent: 'Vos groupes' }),
        el('p', { textContent: 'Rangez vos serveurs par lieu, usage ou client. L’ordre ici est celui de la liste de gauche ; chaque groupe s’y replie d’un clic.' })),
      el('div', { className: 'gr-studio' }, listBox, pane)),
    el('div', { className: 'set-group' },
      el('div', { className: 'set-row-head' }, el('h3', { textContent: 'Idées de groupes' }),
        el('p', { textContent: 'Un clic crée le groupe avec son style ; vous pourrez le renommer et changer sa couleur ou son icône.' })),
      ideas));
}

// Une section = une entrée ici. render(body, saved) remplit le panneau ; saved(promesse) affiche « Enregistré ».
// Avec load, le panneau affiche un squelette le temps du chargement.
const SETTINGS = [
  { id: 'account', group: 'Vous', icon: 'user', label: 'Compte', desc: 'Votre identifiant et votre mot de passe de connexion.', load: loadAccount, render: renderAccount },
  { id: 'security', group: 'Vous', icon: 'shield', label: 'Sécurité', desc: 'Un résumé, la double authentification, la durée des sessions et les appareils connectés.', load: loadAccount, render: renderSecurity },
  { id: 'machines', group: 'Utilisation', icon: 'plug', label: 'Connexions', desc: 'La clé SSH de CometSSH, ce qui s’ouvre au clic sur un serveur, et ce que deviennent les connexions quand vous partez.', load: loadAccount, render: renderMachines },
  { id: 'notify', group: 'Utilisation', icon: 'bell', label: 'Notifications', desc: 'Être prévenu par e-mail ou avec Gotify quand un serveur tombe, en cas d’alerte de sécurité ou de disque presque plein.', load: loadNotify, render: renderNotify },
  { id: 'commands', group: 'Utilisation', icon: 'command', label: 'Commandes', desc: 'Vos commandes habituelles, à taper dans un terminal ou à lancer sur plusieurs serveurs d’un coup.', load: async () => { await loadAccount(); await loadCommands(); }, render: renderCommands },
  { id: 'groups', group: 'Utilisation', icon: 'folder', label: 'Organisation', desc: 'Rangez vos serveurs en groupes, et donnez à chacun une icône et une couleur pour le reconnaître d’un coup d’œil.',
    render(body, saved) {
      renderGroups(body, saved);
      body.append(el('div', { className: 'set-group lk-group' },
        el('div', { className: 'set-row-head' }, el('h3', { textContent: 'Vos serveurs' }),
          el('p', { textContent: 'Une icône, une ou deux lettres et une couleur pour reconnaître chaque serveur d’un coup d’œil : dans la liste, les onglets et l’accueil.' })),
        lookStudio(saved)));
    } },
  { id: 'appearance', icon: 'palette', label: 'Apparence', group: 'Utilisation', desc: 'Mode clair/sombre, couleurs, ambiances, fonds d’écran, animations, identité et page de connexion. Tout s’applique et s’enregistre immédiatement.',
    render(body, saved) {
      const putSet = patch => saved(api('/api/settings', 'PUT', patch).then(() => true, err => { toast(err.message, 'error'); return false; }));
      const quiet = antiCoil();

      // Mode anti coil whine (propre à cet appareil) : coupe tous les effets GPU et masque les options bruyantes.
      const coilSw = el('input', { type: 'checkbox', className: 'switch', checked: quiet, role: 'switch', 'aria-label': 'Mode anti coil whine' });
      coilSw.onchange = () => {
        setAntiCoil(coilSw.checked);
        saved(Promise.resolve(true));
        showSection('appearance');
      };
      body.append(el('div', { className: 'set-group' },
        el('label', { className: 'coil-row' + (quiet ? ' on' : '') },
          el('span', { className: 'hl' },
            el('strong', { textContent: 'Mode anti coil whine' }),
            el('small', { textContent: 'Coupe les animations, flous, transparences, halos et le clignotement du curseur sur cet appareil, et masque les réglages associés.' })),
          coilSw),
        quiet && el('div', { className: 'note ok' }, icon('info'),
          el('span', { textContent: 'Mode anti coil whine actif : seules les options statiques (sans charge GPU continue) sont affichées. Vos autres réglages sont conservés si vous le désactivez.' }))));

      // Mode clair/sombre, densité + bouton Réinitialiser
      const resetBtn = button('refresh', 'Réinitialiser', () => {
        const def = { theme: 'auto', uiMode: 'dark', densite: 'comfortable', ambiance: 'graphite', transparence: 0, animation: 'ciel', fondSombre: 30, fondFlou: 0,
          loginTheme: 'meme', loginAnimation: 'meme', transparenceConnexion: 85, loginFondSombre: 30, loginFondFlou: 0, glow: { login: true, hosts: true },
          surface: 'default', bgPreset: 'none', loginBgPreset: 'meme', itemColor: 'accent', progress: 'shimmer' };
        applyTheme(def.theme); applyMode(def.uiMode); applyDensity(def.densite); applyAmbiance(def.ambiance);
        applyLoginTheme(def.loginTheme); applyLoginFx(def.loginAnimation); applyLoginGlass(def.transparenceConnexion);
        applyLoginFond({ sombre: def.loginFondSombre, flou: def.loginFondFlou }); applyGlow(def.glow);
        applySurface(def.surface); applyBgPreset(def.bgPreset); applyLoginBgPreset(def.loginBgPreset); applyItemColor(def.itemColor); applyProgress(def.progress);
        applyGlass(def.transparence); applyFx(def.animation); applyFond({ sombre: def.fondSombre, flou: def.fondFlou });
        putSet(def).then(() => showSection('appearance'));
      }, 'ghost sm');
      const modeChoice = choice('Mode d’affichage', 'En mode clair, les menus et panneaux passent en clair ; les terminaux gardent un contraste optimal.',
        UI_MODES, uiMode, v => { applyMode(v); putSet({ uiMode: v }); });
      [...modeChoice.querySelectorAll('.seg button')].forEach((b, i) => { b.dataset.uiMode = UI_MODES[i][0]; });
      body.append(el('div', { className: 'set-group' },
        el('div', { className: 'set-row-head look-top-head' },
          el('div', {}, el('h3', { textContent: 'Affichage' }),
            el('p', { textContent: 'Mode clair, sombre ou automatique, et densité de l’interface.' })),
          resetBtn),
        modeChoice,
        choice('Densité', 'Affiche plus d’éléments à l’écran en resserrant les marges de la barre latérale, des cartes et des listes.',
          UI_DENSITIES, uiDensity, v => { applyDensity(v); putSet({ densite: v }); })));

      body.append(el('div', { className: 'set-group' },
        el('div', { className: 'set-row-head' }, el('h3', { textContent: 'Thème visuel' }),
          el('p', { textContent: '11 thèmes complets (Sombre & Clair) avec leur propre palette, couleur d’accent et ambiance lumineuse.' })),
        ambiancePicker(id => {
          applyTheme('auto');
          paintLoginPrev?.();
          putSet({ ambiance: id, theme: 'auto' });
        })));

      const pick = el('div', { className: 'theme-pick' }, el('div', { className: 'swatches' }), el('div', { className: 'tp-slot' }));
      const themeCap = el('p', { className: 'theme-caption' });
      body.append(el('div', { className: 'set-group' },
        el('div', { className: 'set-row-head' }, el('h3', { textContent: 'Couleur d’accent' }),
          el('p', { textContent: 'Utilisée pour les boutons actifs, sélections, liens et le curseur des terminaux. Synchronisée sur tous vos appareils.' })),
        pick, themeCap));
      themePicker(pick, id => { paintLoginPrev?.(); saved(saveTheme(id)); });
      body.append(surfaceGroup(saved), itemColorGroup(saved), presetGroup(saved, { onUpdate: () => paintLoginPrev?.() }));
      body.append(wallpaperGroup(saved, { slot: 'app' }));
      if (!quiet) {
        body.append(el('div', { className: 'set-group' },
          el('div', { className: 'set-row-head' }, el('h3', { textContent: 'Animation de fond' }),
            el('p', { textContent: 'Derrière l’application (et sur la page de connexion si elle suit l’application). Prend votre couleur d’accent et s’arrête quand l’onglet est caché.' })),
          fxPicker(id => putSet({ animation: id }))));

        // Transparence des fenêtres
        const out = el('output', { className: 'range-val' }), fmt = n => n ? n + ' %' : 'Opaques';
        const range = el('input', { type: 'range', min: 0, max: 60, step: 5, value: glassNow(), 'aria-label': 'Transparence des fenêtres' });
        out.textContent = fmt(glassNow());
        range.oninput = () => { out.textContent = fmt(applyGlass(+range.value)); };
        range.onchange = () => putSet({ transparence: applyGlass(+range.value) });
        body.append(el('div', { className: 'set-group' },
          el('div', { className: 'set-row-head' }, el('h3', { textContent: 'Transparence des fenêtres' }),
            el('p', { textContent: 'Laisse voir le fond d’écran et l’animation derrière la barre des serveurs, les panneaux et les terminaux. Les terminaux ne dépassent jamais 30 %.' })),
          el('div', { className: 'range-row' }, el('span', { className: 'range-end', textContent: 'Opaques' }), range, el('span', { className: 'range-end', textContent: '60 %' }), out)));
      }

      // Identité & Page de connexion avec aperçu miniature en direct
      const loginPrev = el('div', { className: 'login-prev' });
      const paintLoginPrev = (draftName = brand.appName, draftSub = brand.subtitle, draftGlass = loginGlassNow()) => {
        const effTheme = loginThemeId === 'meme' ? appThemeId : loginThemeId;
        const ambObj = AMBIANCES.find(([k]) => k === currentAmbiance()) || AMBIANCES[0];
        const acc = effTheme === 'auto'
          ? (isLightMode() ? ambObj[6] : ambObj[5])
          : (THEME_SWATCHES[effTheme] || '#57ad87');
        const opq = quiet ? 1 : (100 - draftGlass) / 100;
        const glowOn = !quiet && glowNow().login;
        const hasWp = !!loginFond.img;
        const kids = [];
        if (hasWp) {
          const wp = el('div', { className: 'lp-wp' });
          wp.style.backgroundImage = `url("${wpUrl(loginFond.img, 'login')}")`;
          if (!quiet && loginFond.flou) wp.style.filter = `blur(${Math.min(loginFond.flou, 12) / 2}px)`;
          const dim = el('div', { className: 'lp-dim' });
          dim.style.opacity = String(loginFond.sombre / 100);
          kids.push(wp, dim);
        } else {
          const effPreset = loginBgPresetId === 'meme' ? bgPresetId : loginBgPresetId;
          const presetInfo = UI_BG_PRESETS.find(([k]) => k === effPreset);
          const aura = el('div', { className: 'lp-aura' });
          if (presetInfo && presetInfo[0] !== 'none') {
            aura.style.backgroundImage = presetInfo[2];
            if (presetInfo[3]) aura.style.backgroundSize = presetInfo[3];
          } else {
            aura.style.background = `radial-gradient(60% 70% at 25% 15%,${acc}44,transparent 70%),radial-gradient(50% 60% at 85% 80%,${acc}28,transparent 70%)`;
          }
          kids.push(aura);
        }
        const card = el('div', { className: 'lp-card' + (glowOn ? ' glow' : '') },
          el('div', { className: 'lp-logo', style: `background:${acc}` }),
          el('b', { className: 'lp-title', textContent: draftName || 'CometSSH' }),
          el('span', { className: 'lp-sub', textContent: draftSub || 'Accès sécurisé à votre infrastructure.' }),
          el('div', { className: 'lp-field' }),
          el('div', { className: 'lp-field' }),
          el('div', { className: 'lp-btn', style: `background:${acc}33;border-color:${acc}88`, textContent: 'Se connecter' }));
        card.style.setProperty('--lp-a', String(opq));
        card.style.setProperty('--lp-v', acc);
        kids.push(card, el('span', { className: 'lp-badge', textContent: 'Aperçu connexion' }));
        loginPrev.replaceChildren(...kids);
      };
      paintLoginPrev();

      const nameIn = el('input', { maxLength: 48, placeholder: 'CometSSH', value: brand.appName || '', autocomplete: 'off' });
      const subIn = el('input', { maxLength: 64, placeholder: 'Accès sécurisé à votre infrastructure.', value: brand.subtitle || '', autocomplete: 'off' });
      nameIn.oninput = () => paintLoginPrev(nameIn.value.trim(), subIn.value.trim());
      subIn.oninput = () => paintLoginPrev(nameIn.value.trim(), subIn.value.trim());
      const brandForm = el('form', { className: 'set-form', onsubmit: e => {
        e.preventDefault();
        const a = nameIn.value.trim(), s = subIn.value.trim();
        applyBrand({ appName: a, subtitle: s });
        paintLoginPrev(a, s);
        putSet({ appName: a, subtitle: s });
      } },
        el('div', { className: 'grid2' }, fieldEl('Nom de l’application', nameIn), fieldEl('Sous-titre', subIn)),
        el('div', { className: 'row-end' }, el('button', { className: 'btn primary sm', textContent: 'Enregistrer l’identité' })));

      const loginThemeOpts = [['meme', 'Comme l’application'], ...EXPLICIT_THEMES];
      const loginThemeSeg = el('div', { className: 'seg wrap', role: 'radiogroup', 'aria-label': 'Couleur de connexion' },
        ...loginThemeOpts.map(([k, lbl]) => {
          const b = el('button', { type: 'button', textContent: lbl, onclick: () => {
            applyLoginTheme(k);
            for (const x of loginThemeSeg.children) x.setAttribute('aria-pressed', x === b);
            paintLoginPrev(nameIn.value.trim(), subIn.value.trim());
            putSet({ loginTheme: k });
          } });
          b.setAttribute('aria-pressed', k === loginThemeId); b.setAttribute('role', 'radio');
          return b;
        }));

      const loginAnimOpts = [['meme', 'Comme l’application'], ...FX_LIST.map(([k, lbl]) => [k, lbl])];
      const loginAnimSeg = el('div', { className: 'seg wrap', role: 'radiogroup', 'aria-label': 'Animation de connexion' },
        ...loginAnimOpts.map(([k, lbl]) => {
          const b = el('button', { type: 'button', textContent: lbl, onclick: () => {
            applyLoginFx(k);
            for (const x of loginAnimSeg.children) x.setAttribute('aria-pressed', x === b);
            putSet({ loginAnimation: k });
          } });
          b.setAttribute('aria-pressed', k === loginFxChoice); b.setAttribute('role', 'radio');
          return b;
        }));

      const outLogin = el('output', { className: 'range-val' }), fmtLogin = n => n === 0 ? 'Opaque' : n === 100 ? 'Totale' : n + ' %';
      const rangeLogin = el('input', { type: 'range', min: 0, max: 100, step: 5, value: loginGlassNow(), 'aria-label': 'Transparence de la fenêtre de connexion' });
      outLogin.textContent = fmtLogin(loginGlassNow());
      rangeLogin.oninput = () => { const n = applyLoginGlass(+rangeLogin.value); outLogin.textContent = fmtLogin(n); paintLoginPrev(nameIn.value.trim(), subIn.value.trim(), n); };
      rangeLogin.onchange = () => putSet({ transparenceConnexion: applyLoginGlass(+rangeLogin.value) });

      body.append(el('div', { className: 'set-group' },
        el('div', { className: 'set-row-head' }, el('h3', { textContent: 'Identité & page de connexion' }),
          el('p', { textContent: quiet ? 'Nom affiché, aperçu en direct et couleur d’accent de la page de connexion.' : 'Nom affiché, aperçu en direct, accent, animation et transparence de la fenêtre de connexion.' })),
        loginPrev,
        brandForm,
        el('div', { className: 'set-choice' }, el('div', {}, el('strong', { textContent: 'Couleur d’accent connexion' }), el('p', { textContent: 'Couleur propre à l’écran de connexion.' })), loginThemeSeg),
        !quiet && el('div', { className: 'set-choice' }, el('div', {}, el('strong', { textContent: 'Animation de connexion' }), el('p', { textContent: 'Animation indépendante pour la page de connexion.' })), loginAnimSeg),
        !quiet && el('div', { className: 'set-choice' },
          el('div', {}, el('strong', { textContent: 'Fenêtre de connexion' }),
            el('p', { textContent: 'Transparence de la carte de connexion : jusqu’à 100 % (totale) pour profiter pleinement du fond derrière.' }))),
        !quiet && el('div', { className: 'range-row' }, el('span', { className: 'range-end', textContent: 'Opaque' }), rangeLogin, el('span', { className: 'range-end', textContent: '100 %' }), outLogin)));

      body.append(presetGroup(saved, { login: true, onUpdate: () => paintLoginPrev(nameIn.value.trim(), subIn.value.trim()) }));
      body.append(wallpaperGroup(saved, { slot: 'login', onUpdate: () => paintLoginPrev(nameIn.value.trim(), subIn.value.trim()) }));

      if (!quiet) {
        const glowRow = (zone, title, text, demo) => {
          const sw = el('input', { type: 'checkbox', className: 'switch glow-switch', checked: glowNow()[zone], role: 'switch', 'aria-label': 'Halos : ' + title });
          sw.dataset.zone = zone;
          sw.onchange = () => {
            const before = glowNow(), g = applyGlow({ ...before, [zone]: sw.checked });
            paintLoginPrev(nameIn.value.trim(), subIn.value.trim());
            saved(api('/api/settings', 'PUT', { glow: g }).then(() => true, err => { toast(err.message, 'error'); applyGlow(before); paintLoginPrev(nameIn.value.trim(), subIn.value.trim()); return false; }));
          };
          return el('label', { className: 'glow-row' }, demo, el('span', { className: 'hl' }, el('strong', { textContent: title }), el('small', { textContent: text })), sw);
        };
        body.append(el('div', { className: 'set-group' },
          el('div', { className: 'set-row-head' }, el('h3', { textContent: 'Halos de lumière' }),
            el('p', { textContent: 'Des lueurs colorées, à garder là où vous les aimez. Coupés, rien d’autre ne change : l’interface est simplement plus sobre.' })),
          el('div', { className: 'glow-rows' },
            glowRow('login', 'Page de connexion', 'La nébuleuse et le scintillement des étoiles derrière la connexion et l’assistant.',
              el('span', { className: 'glow-demo login', ariaHidden: 'true' }, el('i'), el('b'))),
            glowRow('hosts', 'Icônes des serveurs', 'Les reflets autour des avatars et des connexions actives, et le halo de l’écran d’accueil.',
              el('span', { className: 'glow-demo hosts', ariaHidden: 'true' }, el('i'), el('b'))))));
      }

      body.append(el('div', { className: 'set-group' },
        el('div', { className: 'set-row-head' }, el('h3', { textContent: 'Onglet serveur actif' }),
          el('p', { textContent: 'Utilise la couleur du serveur (réglable dans Organisation) pour repérer tout de suite la machine ouverte. Choix gardé sur cet appareil.' })),
        choice('Style de coloration', 'Appliqué en direct sur la barre des serveurs et la barre SSH/SFTP.',
          [['off', 'Neutre'], ['discret', 'Discret'], ['marque', 'Marqué']], tabTintNow(), v => applyTabTint(v))));

      // Animations & barres de progression : masqués en mode anti coil whine
      if (!quiet) {
        body.append(progressGroup(saved));
        const motionNote = motionOff()
          ? el('div', { className: 'note' }, icon('info'), el('span', { textContent: 'Animations désactivées sur cet appareil : fond fixe et effets coupés (idéal pour éviter toute charge GPU ou grésillement audio).' }))
          : motionQuery.matches
            ? el('div', { className: 'note warn' }, icon('info'), el('span', { textContent: 'Cet appareil demande de réduire les animations (réglage d’accessibilité, ou économiseur de batterie). Avec « Suivre l’appareil », les animations restent immobiles.' }))
            : el('div', { className: 'note' }, icon('info'), el('span', { textContent: 'Cet appareil ne demande pas de réduire les animations : elles sont actives avec « Suivre l’appareil » ou « Toujours ».' }));
        body.append(el('div', { className: 'set-group' },
          el('div', { className: 'set-row-head' }, el('h3', { textContent: 'Animations' }),
            el('p', { textContent: 'Choix gardé sur cet appareil seulement : vos autres appareils ne changent pas.' })),
          choice('Sur cet appareil', '« Désactivées » fige le fond et coupe tous les effets en continu sur cet appareil.',
            [['auto', 'Suivre l’appareil'], ['always', 'Toujours'], ['off', 'Désactivées']], motionMode(), v => { setMotion(v); saved(Promise.resolve(true)); showSection('appearance'); }),
          motionNote));
      }
    } },
  { id: 'device', group: 'Système', icon: 'monitor', label: 'Cet appareil', desc: 'CometSSH en application sur cet appareil, et ce que ce navigateur garde en mémoire.', render: renderDevice },
  { id: 'backup', group: 'Système', icon: 'archive', label: 'Sauvegarde', desc: 'Sauvegarde automatique, export dans un fichier, restauration.', load: async () => { await loadAccount(); await loadNotify(); }, render: renderBackup },
];
let settingsSection = SETTINGS[0].id, sectionSeq = 0;
function openSettings(id = settingsSection) {
  closeDrawer();
  const links = $('#setLinks');
  links.replaceChildren(...SETTINGS.flatMap((sec, i) => {
    const b = el('button', { type: 'button', className: 'set-link', onclick: () => showSection(sec.id) }, icon(sec.icon), el('span', { textContent: sec.label }));
    b.dataset.id = sec.id; b.setAttribute('role', 'tab');
    return sec.group !== SETTINGS[i - 1]?.group ? [el('p', { className: 'set-sub', role: 'presentation', textContent: sec.group }), b] : [b];
  }));
  links.onkeydown = e => {
    const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!d) return;
    e.preventDefault();
    const i = SETTINGS.findIndex(x => x.id === settingsSection), n = SETTINGS.length;
    showSection(SETTINGS[(i + d + n) % n].id); links.querySelector('[aria-selected=true]').focus();
  };
  showSection(id);
  const dlg = $('#settingsDialog');
  openPage(dlg);
  try { sessionStorage.setItem('bastion.page', 'settings:' + settingsSection); } catch {}
  dlg.addEventListener('close', () => {
    if (!dashUnloading) { try { if ((sessionStorage.getItem('bastion.page') || '').startsWith('settings:')) sessionStorage.removeItem('bastion.page'); } catch {} }
  }, { once: true });
  links.querySelector('[aria-selected=true]')?.focus();
}
let savedTimer = 0;
function showSection(id) {
  const sec = SETTINGS.find(x => x.id === id) || SETTINGS[0];
  settingsSection = sec.id;
  if ($('#settingsDialog').open) { try { sessionStorage.setItem('bastion.page', 'settings:' + sec.id); } catch {} }
  for (const b of $('#setLinks').querySelectorAll('.set-link')) {
    const on = b.dataset.id === sec.id;
    b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1;
    // Sur téléphone, le menu défile : l'onglet choisi y est ramené en vue.
    if (on && b.scrollIntoView) requestAnimationFrame(() => b.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }));
  }
  $('#setSectionTitle').textContent = sec.label; $('#setSectionDesc').textContent = sec.desc;
  $('#setSaved').replaceChildren();
  const body = $('#setBody'); body.replaceChildren(); body.scrollTop = 0;
  const my = ++sectionSeq;
  if (sec.load) {
    skeleton(body);
    sec.load().then(() => { if (my === sectionSeq) { body.replaceChildren(); render(); } },
      err => { if (my === sectionSeq) body.replaceChildren(el('div', { className: 'note error' }, icon('alert'), el('span', { textContent: err.message }))); });
  } else render();
  function render() { sec.render(body, async promise => {
    const tag = $('#setSaved'); clearTimeout(savedTimer);
    tag.className = 'saved wait'; tag.replaceChildren(el('span', { className: 'spin' }), 'Enregistrement…');
    const ok = await promise;
    tag.className = 'saved ' + (ok ? 'ok' : 'error');
    tag.replaceChildren(icon(ok ? 'check' : 'alert'), ok ? 'Enregistré' : 'Non enregistré');
    savedTimer = setTimeout(() => tag.replaceChildren(), 2200);
  }); }
}

