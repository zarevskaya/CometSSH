/* ---------- Notifications (Paramètres › Notifications, et l'étape « Alertes » de l'assistant) ----------
   Deux canaux, Gotify et e-mail, et des évènements communs. Les mêmes blocs servent aux deux endroits :
   gotifyForm(), emailForm(), eventsBox(), enregistrés par saveNotify(). */
const NOTIFY_EVENTS = [
  ['down', 'Serveur injoignable', 'Après deux vérifications manquées (une coupure de quelques secondes ne prévient pas), puis quand il répond de nouveau.'],
  ['security', 'Alerte de sécurité', 'Connexion réussie juste après une série d’échecs, attaque par force brute sans fail2ban, empreinte du serveur changée.'],
  ['disk', 'Disque presque plein', 'Disque principal rempli à 90 % ou plus. Un seul message, jusqu’à ce qu’il redescende sous 85 %.'],
  ['updates', 'Mises à jour en attente', 'Mises à jour de sécurité à installer, ou redémarrage nécessaire. Un seul message par serveur, jusqu’à ce qu’elles soient installées. Vérifié au plus une fois par heure.'],
  ['backup', 'Sauvegarde automatique en échec', 'Si elle est activée (Paramètres › Sauvegarde). Un seul message, jusqu’à ce qu’une sauvegarde réussisse de nouveau.'],
];
// Fournisseurs courants : serveur, port et chiffrement pré-remplis, et où créer le mot de passe d'application.
const MAIL_PROVIDERS = [
  ['gmail', 'Gmail', 'smtp.gmail.com', 587, 'starttls', 'Gmail exige un « mot de passe d’application » : compte Google › Sécurité › Validation en deux étapes (à activer) › Mots de passe des applications.'],
  ['icloud', 'iCloud', 'smtp.mail.me.com', 587, 'starttls', 'iCloud exige un « mot de passe pour app » : appleid.apple.com › Connexion et sécurité › Mots de passe pour app. Identifiant : votre adresse @icloud.com.'],
  ['free', 'Free', 'smtp.free.fr', 465, 'tls', 'Identifiant : votre adresse @free.fr complète, avec son mot de passe. L’envoi doit être autorisé dans votre espace Free (« Gérer mon compte mail »).'],
  ['orange', 'Orange', 'smtp.orange.fr', 465, 'tls', 'Identifiant : votre adresse @orange.fr complète, avec le mot de passe de la messagerie.'],
  ['ovh', 'OVH', 'ssl0.ovh.net', 465, 'tls', 'Identifiant : l’adresse e-mail complète de votre domaine, avec son mot de passe.'],
  ['infomaniak', 'Infomaniak', 'mail.infomaniak.com', 465, 'tls', 'Identifiant : l’adresse e-mail complète, avec son mot de passe (ou un mot de passe d’application si la double authentification est active).'],
  ['other', 'Autre', '', 587, 'auto', 'Les réglages SMTP sont donnés par votre fournisseur de messagerie (souvent dans son aide, rubrique « logiciel de messagerie »).'],
];
const providerOf = host => MAIL_PROVIDERS.find(p => p[2] && p[2] === host)?.[0] || (host ? 'other' : 'gmail');
const NOTIFY_FIELDS = { url: 'url', token: 'token', mailHost: 'host', mailPort: 'port', mailUser: 'user', mailPassword: 'password', mailFrom: 'from', mailTo: 'to', ntfyUrl: 'ntfyUrl', ntfyToken: 'ntfyToken', discordUrl: 'discordUrl' };

// Enregistre ; si le serveur demande une confirmation (alertes réduites), ouvre la fenêtre d'identité puis recommence.
async function saveNotify(patch) {
  try { return await api('/api/notify', 'PUT', patch); }
  catch (x) {
    if (!x.data?.confirm) throw x;
    const r = await confirmIdentity({ title: 'Moins d’alertes', detail: 'Couper ou réduire les notifications demande votre mot de passe : quelqu’un qui aurait volé votre session ne pourrait pas faire taire CometSSH.', ok: 'Confirmer', totp: !!acct?.totp },
      v => api('/api/notify', 'PUT', { ...patch, ...v }));
    if (!r || r instanceof Error) throw r || Object.assign(new Error('Non enregistré'), { quiet: true });
    return r;
  }
}

// Résultat d'essai et erreurs, communs aux deux formulaires.
function testArea(inputs) {
  const err = el('p', { className: 'error', role: 'alert' });
  const result = el('div', { className: 'note', role: 'status', hidden: true });
  const showResult = (cls, ico, text) => { result.className = 'note ' + cls; result.hidden = false; result.replaceChildren(icon(ico), el('span', { textContent: text })); };
  const clear = () => { err.textContent = ''; result.hidden = true; };
  const focusOn = field => inputs[NOTIFY_FIELDS[field]]?.focus();
  for (const i of Object.values(inputs)) i.addEventListener('input', clear);
  return { err, result, show: showResult, clear, focusOn, fail(x) { err.textContent = x.message; focusOn(x.data?.field); } };
}
async function runTest(btn, t, body, waitText, okText) {
  t.clear(); busy(btn, true); t.show('wait', 'refresh', waitText);
  try { const r = await api('/api/notify/test', 'POST', body()); t.show('ok', 'check', okText(r)); }
  catch (x) { t.show('error', 'alert', x.message); t.focusOn(x.data?.field); }
  busy(btn, false);
}

/* ---------- Gotify ---------- */
function gotifyForm(data, { wizard = false } = {}) {
  const tokenHint = has => has ? 'Jeton enregistré · laissez vide pour le garder' : 'Jeton de l’application';
  const url = el('input', { value: data.url, placeholder: 'https://gotify.mondomaine.fr', spellcheck: false, autocapitalize: 'none', autocomplete: 'off' });
  const token = el('input', { type: 'password', placeholder: tokenHint(data.hasToken), autocomplete: 'off', spellcheck: false });
  const t = testArea({ url, token });
  const values = () => ({ url: url.value.trim(), ...(token.value.trim() && { token: token.value.trim() }) });
  const testBtn = button('bell', 'Envoyer un essai', () => runTest(testBtn, t, values, 'Envoi d’un message d’essai…', () => 'Message envoyé : vérifiez qu’il est bien arrivé sur votre téléphone.'));
  const how = el('details', { className: 'nt-how' }, el('summary', { textContent: wizard ? 'Qu’est-ce que Gotify, et où trouver le jeton ?' : 'Où trouver le jeton ?' }),
    el('ol', {},
      el('li', { textContent: 'Gotify est un petit serveur de notifications à installer chez vous (en conteneur Docker, comme CometSSH), avec une application Android qui reçoit les messages.' }),
      el('li', {}, 'Dans l’interface web de Gotify : ', el('strong', { textContent: 'Apps' }), ' › ', el('strong', { textContent: 'Create application' }), ', nommez-la « CometSSH ».'),
      el('li', {}, 'Copiez son ', el('strong', { textContent: 'Token' }), ' et collez-le ici, avec l’adresse de Gotify (celle que vous ouvrez dans le navigateur).'),
      el('li', {}, 'L’adresse doit commencer par ', el('strong', { textContent: 'https://' }), ' : sans chiffrement, le jeton et vos alertes passeraient en clair sur le réseau. Mettez Gotify derrière votre reverse proxy, avec un certificat.')));
  const insecure = data.insecureUrl && el('div', { className: 'note warn' }, icon('alert'),
    el('span', { textContent: 'Adresse non chiffrée (http://) : par sécurité, plus aucune alerte n’est envoyée à Gotify. Indiquez son adresse en https://, puis enregistrez.' }));
  return {
    node: el('div', { className: 'nt-form' }, ...(insecure ? [insecure] : []),
      el('div', { className: 'grid2 nt-grid' }, fieldEl('Adresse de Gotify', url), fieldEl('Jeton de l’application', token)),
      how, el('div', { className: 'row-end nt-test' }, testBtn), t.result, t.err),
    values,
    filled: () => !!url.value.trim() && (!!token.value.trim() || data.hasToken),
    focus: () => (url.value ? token : url).focus(),
    fail: t.fail, clear: t.clear,
  };
}

/* ---------- E-mail ---------- */
function emailForm(data) {
  const e = data.email;
  const inp = (value, placeholder, extra = {}) => el('input', { value: value ?? '', placeholder, spellcheck: false, autocapitalize: 'none', autocomplete: 'off', ...extra });
  const host = inp(e.host, 'smtp.exemple.fr'), port = inp(e.port, '587', { inputMode: 'numeric' });
  const user = inp(e.user, 'moi@exemple.fr'), from = inp(e.from, 'Comme l’identifiant'), to = inp(e.to.join(', '), 'Comme l’identifiant');
  const password = el('input', { type: 'password', placeholder: e.hasPassword ? 'Mot de passe enregistré · laissez vide pour le garder' : 'Mot de passe (d’application)', autocomplete: 'new-password', spellcheck: false });
  const t = testArea({ host, port, user, password, from, to });
  let security = e.security || 'auto';
  const secSeg = el('div', { className: 'seg nt-sec', role: 'radiogroup', ariaLabel: 'Chiffrement' }, ...[['auto', 'Automatique'], ['tls', 'TLS'], ['starttls', 'STARTTLS'], ['none', 'Aucun']].map(([v, l]) => {
    const b = el('button', { type: 'button', textContent: l, onclick: () => setSec(v) }); b.dataset.v = v; b.setAttribute('role', 'radio'); return b;
  }));
  function setSec(v) { security = v; for (const b of secSeg.children) b.setAttribute('aria-pressed', b.dataset.v === v); t.clear(); }
  setSec(security);
  const tip = el('div', { className: 'note nt-tip' });
  const custom = el('div', { className: 'nt-custom' });
  const provSel = el('select', { className: 'nt-prov', onchange: () => pick(provSel.value, true) },
    ...MAIL_PROVIDERS.map(([v, l]) => el('option', { value: v, textContent: l })));
  function pick(v, fill) {
    provSel.value = v;
    const p = MAIL_PROVIDERS.find(x => x[0] === v);
    if (fill && v !== 'other') { host.value = p[2]; port.value = p[3]; setSec(p[4]); }
    if (fill && v === 'other') { if (MAIL_PROVIDERS.some(x => x[2] && x[2] === host.value)) host.value = ''; setSec('auto'); }
    custom.hidden = v !== 'other';
    tip.replaceChildren(icon('bulb'), el('span', { textContent: p[5] }));
    t.clear();
  }
  pick(providerOf(e.host), !e.host);
  const values = () => {
    const u = user.value.trim(), self = /@/.test(u) ? u : '';
    return { host: host.value.trim(), port: Number(port.value) || (security === 'tls' ? 465 : 587), security, user: u,
      from: from.value.trim() || self, to: to.value.trim() || self, ...(password.value && { password: password.value }) };
  };
  const testBtn = button('mail', 'Envoyer un e-mail d’essai', () => runTest(testBtn, t, () => ({ channel: 'email', email: values() }),
    'Envoi d’un e-mail d’essai…', r => `E-mail envoyé à ${values().to}${security === 'auto' && r.security ? ` (chiffrement détecté : ${r.security === 'tls' ? 'TLS' : 'STARTTLS'})` : ''} : vérifiez votre boîte (et les indésirables).`));
  custom.append(el('div', { className: 'grid-addr' }, fieldEl('Serveur d’envoi (SMTP)', host), fieldEl('Port', port)),
    el('div', { className: 'field' }, el('span', { textContent: 'Chiffrement' }), secSeg,
      el('small', { className: 'help', textContent: 'Automatique : CometSSH trouve tout seul entre TLS (port 465) et STARTTLS (port 587), sans jamais envoyer le mot de passe en clair. « Aucun » seulement pour un relais sur votre réseau, sans mot de passe.' })));
  return {
    node: el('div', { className: 'nt-form' },
      fieldEl('Votre messagerie', provSel), tip, custom,
      el('div', { className: 'grid2 nt-grid' }, fieldEl('Adresse du compte', user), fieldEl('Mot de passe', password)),
      el('div', { className: 'grid2 nt-grid' }, fieldEl('Expéditeur', from, 'Laissez vide : l’adresse du compte.'), fieldEl('Envoyer à', to, 'Vide : à vous-même. Plusieurs : séparées par des virgules.')),
      el('div', { className: 'row-end nt-test' }, testBtn), t.result, t.err),
    values,
    filled: () => { const v = values(); return !!(v.host && v.to && v.from && (!v.user || v.password || e.hasPassword)); },
    focus: () => (!host.value ? host : !user.value ? user : password).focus(),
    fail: t.fail, clear: t.clear,
  };
}

/* ---------- ntfy ---------- */
function ntfyForm(data) {
  const ntfyData = data.ntfy || { url: '', hasToken: false };
  const ntfyUrl = el('input', { value: ntfyData.url || '', placeholder: 'https://ntfy.sh/mon-topic', spellcheck: false, autocapitalize: 'none', autocomplete: 'off' });
  const ntfyToken = el('input', { type: 'password', placeholder: ntfyData.hasToken ? 'Jeton enregistré · laissez vide pour le garder' : 'Jeton Bearer (facultatif)', autocomplete: 'off', spellcheck: false });
  const t = testArea({ ntfyUrl, ntfyToken });
  const values = () => ({ url: ntfyUrl.value.trim(), ...(ntfyToken.value.trim() && { token: ntfyToken.value.trim() }) });
  const testBtn = button('bell', 'Envoyer un essai', () => runTest(testBtn, t, () => ({ channel: 'ntfy', ntfy: values() }),
    'Envoi d’un message d’essai ntfy…', () => 'Message ntfy envoyé !'));
  return {
    node: el('div', { className: 'nt-form' },
      el('div', { className: 'grid2 nt-grid' }, fieldEl('Adresse du topic ntfy (HTTPS)', ntfyUrl), fieldEl('Jeton Bearer (optionnel)', ntfyToken)),
      el('div', { className: 'row-end nt-test' }, testBtn), t.result, t.err),
    values,
    filled: () => !!ntfyUrl.value.trim(),
    focus: () => ntfyUrl.focus(),
    fail: t.fail, clear: t.clear,
  };
}

/* ---------- Discord ---------- */
function discordForm(data) {
  const dc = data.discord || { hasUrl: false };
  const discordUrl = el('input', { type: 'password', placeholder: dc.hasUrl ? 'Webhook enregistré · laissez vide pour le garder' : 'https://discord.com/api/webhooks/…', spellcheck: false, autocapitalize: 'none', autocomplete: 'off' });
  const t = testArea({ discordUrl });
  const values = () => ({ ...(discordUrl.value.trim() && { url: discordUrl.value.trim() }) });
  const testBtn = button('bell', 'Envoyer un essai', () => runTest(testBtn, t, () => ({ channel: 'discord', discord: values() }),
    'Envoi d’un message d’essai Discord…', () => 'Message Discord envoyé !'));
  return {
    node: el('div', { className: 'nt-form' },
      fieldEl('URL du Webhook Discord (HTTPS)', discordUrl),
      el('div', { className: 'row-end nt-test' }, testBtn), t.result, t.err),
    values,
    filled: () => !!(discordUrl.value.trim() || dc.hasUrl),
    focus: () => discordUrl.focus(),
    fail: t.fail, clear: t.clear,
  };
}

/* ---------- Évènements ---------- */
function eventsBox(data) {
  const checks = NOTIFY_EVENTS.map(([k, t, d]) => { const c = checkRow(t, d, data.events[k] !== false); c.input.dataset.k = k; return c; });
  return { node: el('div', { className: 'nt-events' }, ...checks.map(c => c.row)),
    values: () => Object.fromEntries(checks.map(c => [c.input.dataset.k, c.input.checked])) };
}

/* ---------- Paramètres › Notifications ---------- */
let notifyData = null;
// Déclarée avec function (et non const) : la liste des Paramètres (12-parametres.js, chargé avant) y fait référence.
async function loadNotify() { await loadAccount(); notifyData = await api('/api/notify'); }
function renderNotify(body) {
  const d = notifyData, st = d.status;
  // Un canal : interrupteur, formulaire, Enregistrer.
  function channel({ title, text, on, label, form: formEl, patch, todo }) {
    const sw = el('input', { type: 'checkbox', className: 'switch', checked: on, role: 'switch', 'aria-label': 'Alertes par ' + label });
    sw.onchange = () => { if (sw.checked && !formEl.filled()) { toast('Complétez d’abord les réglages ci-dessous', 'info'); sw.checked = false; formEl.focus(); } };
    const saveBtn = button('save', 'Enregistrer', async () => {
      formEl.clear(); busy(saveBtn, true);
      try { notifyData = await saveNotify(patch(formEl.values(), sw.checked)); toast(sw.checked ? `Alertes par ${label} actives` : 'Enregistré', 'ok'); showSection('notify'); }
      catch (x) { if (!x?.quiet) formEl.fail(x); busy(saveBtn, false); }
    }, 'primary');
    return group([title, ' ', pill(on, 'Actif', 'Inactif')], text,
      todo && el('div', { className: 'note warn' }, icon('alert'), el('span', { textContent: todo })),
      el('label', { className: 'nt-switch' }, el('span', { className: 'hl' }, el('strong', { textContent: 'Envoyer les alertes par ' + label })), sw),
      formEl.node, el('div', { className: 'row-end' }, saveBtn));
  }
  body.append(
    // Après une restauration sans mot de passe ni jeton (pas dans le fichier) : le canal est réglé mais ne peut rien envoyer.
    channel({ title: 'E-mail', label: 'e-mail', on: d.email.enabled && (!d.email.user || d.email.hasPassword), form: emailForm(d),
      todo: d.email.enabled && d.email.user && !d.email.hasPassword && 'Mot de passe du compte d’envoi à ressaisir (il n’était pas dans la sauvegarde restaurée) : en attendant, aucun e-mail ne part.',
      text: 'Un e-mail à chaque alerte, envoyé depuis votre propre compte de messagerie (Gmail, Free, Orange, OVH…).',
      patch: (v, on) => ({ email: { ...v, enabled: on } }) }),
    channel({ title: 'Gotify', label: 'Gotify', on: d.enabled && d.hasToken, form: gotifyForm(d),
      todo: d.enabled && d.url && !d.hasToken && 'Jeton de l’application à ressaisir (il n’était pas dans la sauvegarde restaurée) : en attendant, aucune notification ne part.',
      text: 'Une notification sur votre téléphone, via votre serveur Gotify et son application Android.',
      patch: (v, on) => ({ ...v, enabled: on }) }),
    channel({ title: 'ntfy', label: 'ntfy', on: !!(d.ntfy?.enabled && d.ntfy?.url), form: ntfyForm(d),
      text: 'Notifications push légères via ntfy.sh ou votre propre serveur ntfy en HTTPS.',
      patch: (v, on) => ({ ntfy: { ...v, enabled: on } }) }),
    channel({ title: 'Discord', label: 'Discord', on: !!(d.discord?.enabled && d.discord?.hasUrl), form: discordForm(d),
      text: 'Alerte directement dans un salon Discord via un Webhook HTTPS.',
      patch: (v, on) => ({ discord: { ...v, enabled: on } }) }));

  // Évènements, communs aux deux canaux
  const ev = eventsBox(d);
  const evBtn = button('save', 'Enregistrer', async () => {
    busy(evBtn, true);
    try { notifyData = await saveNotify({ events: ev.values() }); toast('Évènements enregistrés', 'ok'); showSection('notify'); }
    catch (x) { if (!x?.quiet) toast(x.message, 'error'); busy(evBtn, false); }
  });
  body.append(group('Me prévenir en cas de…', `Par e-mail comme avec Gotify. Chaque serveur est vérifié toutes les ${st.interval} minutes par SSH, en lecture seule, même quand CometSSH est fermé.`,
    ev.node, el('div', { className: 'row-end' }, evBtn)));

  // État de la surveillance
  const label = { ok: ['Joignable', 'ok'], down: ['Injoignable', 'bad'], error: ['Échec de la dernière vérification', 'warn'], nocred: ['Non surveillé : aucun identifiant enregistré', ''], nofp: ['Non surveillé : empreinte à confirmer (Modifier › Vérifier l’empreinte)', 'warn'], unknown: ['Pas encore vérifié', ''] };
  const rows = st.hosts.map(h => {
    const [text, cls] = label[h.state] || label.unknown;
    const detail = [h.since && `panne constatée ${ago(new Date(h.since).toISOString())}`, h.error && h.state !== 'ok' && h.error, h.disk != null && `disque ${h.disk} %`].filter(Boolean).join(' · ');
    return el('div', { className: 'nt-host' }, el('span', { className: 'nt-dot ' + cls }), el('span', { className: 'hl' }, el('strong', { textContent: h.name }), detail && el('small', { textContent: detail })),
      el('span', { className: 'nt-state ' + cls, textContent: text }));
  });
  const checkBtn = st.active && button('refresh', 'Vérifier maintenant', async () => {
    busy(checkBtn, true);
    try { notifyData = await api('/api/notify/check', 'POST'); showSection('notify'); toast('Vérification terminée', 'ok'); }
    catch (x) { toast(x.message, 'error'); busy(checkBtn, false); }
  });
  body.append(group('Surveillance', !st.active ? 'Rien n’est vérifié tant qu’aucun canal n’est actif.'
      : st.last ? `Dernière vérification ${ago(new Date(st.last).toISOString())}.` : st.running ? 'Vérification en cours…' : 'Première vérification dans quelques instants.',
    rows.length ? el('div', { className: 'nt-hosts' }, ...rows) : el('p', { className: 'help', textContent: 'Aucun serveur pour l’instant.' }),
    checkBtn && el('div', { className: 'row-end' }, checkBtn)));
}

/* ---------- Étape « Alertes » de l'assistant : un canal au choix, puis les évènements ---------- */
function notifyWizard(data) {
  const forms = { email: emailForm(data), gotify: gotifyForm(data, { wizard: true }) };
  let chosen = data.enabled && !data.email.enabled ? 'gotify' : 'email';
  const slot = el('div');
  const seg = el('div', { className: 'seg nt-chan', role: 'group', ariaLabel: 'Comment être prévenu' }, ...[['email', 'mail', 'Par e-mail'], ['gotify', 'bell', 'Avec Gotify']].map(([v, ico, l]) => {
    const b = el('button', { type: 'button', onclick: () => choose(v) }, icon(ico), l); b.dataset.v = v; return b;
  }));
  function choose(v) { chosen = v; for (const b of seg.children) b.setAttribute('aria-pressed', b.dataset.v === v); slot.replaceChildren(forms[v].node); }
  choose(chosen);
  const ev = eventsBox(data);
  return {
    node: el('div', { className: 'nt-wiz' }, seg, slot, el('p', { className: 'nt-sub', textContent: 'Me prévenir en cas de…' }), ev.node),
    filled: () => forms[chosen].filled(),
    focus: () => forms[chosen].focus(),
    async save() {
      const f = forms[chosen];
      f.clear();
      try { return await saveNotify(chosen === 'email' ? { email: { ...f.values(), enabled: true }, events: ev.values() } : { ...f.values(), enabled: true, events: ev.values() }); }
      catch (x) { if (!x?.quiet) f.fail(x); return null; }
    },
    channel: () => chosen,
  };
}
