/* ---------- Assistant de première installation ---------- */
const wizard = (() => {
  const W = $('#wizard'), steps = [...W.querySelectorAll('.wiz-step')];
  const acc = $('#wizAccount'), hf = $('#wizHost'), added = [];
  let step = 0, accountPw = '';
  const kit = hostFormKit(hf, $('#wizTest'));

  function go(n) {
    step = n;
    if (n === 1) reset2fa();   // mot de passe demandé seulement s'il n'est plus en mémoire
    for (const s of steps) s.hidden = Number(s.dataset.step) !== n;
    for (const li of $('#wizSteps').children) {
      const i = Number(li.dataset.step);
      li.classList.toggle('cur', i === n); li.classList.toggle('done', i < n);
      if (i === n) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    }
    $('#wizBar').style.width = Math.min(100, n / 5 * 100) + '%';
    sessionStorage.setItem('bastion.wizard', n);
    if (n === 3) paintNotify();
    const first = steps[Math.min(n, 5)].querySelector('input:not([type=hidden]),[aria-checked=true],.btn.primary');
    setTimeout(() => first?.focus({ preventScroll: true }), 60);
  }

  /* Étape 1 : compte administrateur */
  /* Code d'installation : trois cases de 4 caractères, tirets déjà affichés entre elles.
     La saisie passe seule à la case suivante ; un « - » tapé par habitude est ignoré ; Retour arrière revient en arrière ;
     un code collé (avec ou sans tirets) se répartit dans les trois cases. */
  const boxes = [...acc.querySelectorAll('.code-boxes input')];
  const clean = s => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const codeValue = () => boxes.map(b => b.value).join('-');
  const firstIncomplete = () => boxes.find(b => b.value.length < 4);
  const focusBox = (b, at = b.value.length) => { b.focus(); b.setSelectionRange(at, at); };
  const refresh = () => { for (const b of boxes) b.classList.toggle('full', b.value.length === 4); $('#wizAccountError').textContent = ''; };
  boxes.forEach((b, i) => {
    b.addEventListener('input', () => {
      let chars = clean(b.value), k = i;
      b.value = chars.slice(0, 4); chars = chars.slice(4);
      while (chars && k < 2) { k++; boxes[k].value = chars.slice(0, 4); chars = chars.slice(4); }   // débordement ou collage
      refresh();
      if (boxes[k].value.length === 4) {
        const next = boxes.slice(k + 1).find(x => x.value.length < 4);
        if (next) focusBox(next); else if (!firstIncomplete()) acc.elements.username.focus();
      } else if (k !== i) focusBox(boxes[k]);
    });
    b.addEventListener('keydown', e => {
      const start = b.selectionStart, end = b.selectionEnd;
      if (e.key === '-' || e.key === ' ') { e.preventDefault(); if (b.value.length === 4 && i < 2) focusBox(boxes[i + 1]); }   // tiret tapé par habitude : sans effet
      else if (e.key === 'Backspace' && start === 0 && end === 0 && i > 0) {
        e.preventDefault(); const p = boxes[i - 1]; p.value = p.value.slice(0, -1); refresh(); focusBox(p);
      }
      else if (e.key === 'ArrowLeft' && start === 0 && end === 0 && i > 0) { e.preventDefault(); focusBox(boxes[i - 1]); }
      else if (e.key === 'ArrowRight' && start === b.value.length && i < 2) { e.preventDefault(); focusBox(boxes[i + 1], 0); }
    });
    b.addEventListener('focus', () => { if (b.value.length === 4) b.select(); });
  });
  acc.elements.password.oninput = e => {
    const n = pwScore(e.target.value), m = $('#wizMeter');
    m.dataset.score = n; $('.mt', m).textContent = PW_LABELS[n];
  };
  acc.onsubmit = async e => {
    e.preventDefault();
    const f = acc.elements, err = $('#wizAccountError'), b = $('#wizAccountBtn');
    const fail = (msg, input) => { err.textContent = msg; input?.focus(); };
    err.textContent = '';
    if (firstIncomplete()) return fail('Saisissez les 12 caractères du code d’installation.', firstIncomplete());
    const bad = accountError(f.username.value, f.password.value, f.confirm.value);
    if (bad) return fail(bad, bad === PW_SHORT ? f.password : bad.startsWith('Identifiant') ? f.username : f.confirm);
    busy(b, true);
    try {
      await api('/api/setup', 'POST', { code: codeValue(), username: f.username.value.trim(), password: f.password.value });
      accountPw = f.password.value;   // gardé le temps de l'étape suivante, pour ne pas le redemander
      acc.reset(); toast('Compte administrateur créé', 'ok'); go(1);
    } catch (x) { fail(x.message, /code/i.test(x.message) ? boxes[0] : null); }
    busy(b, false);
  };

  /* Étape 2 : double authentification (facultative) */
  const tfaBox = $('#wiz2fa'), tfaIntro = tfaBox.innerHTML;
  let tfaOn = false;
  function leave2fa() { accountPw = ''; go(2); }
  function reset2fa() {
    tfaBox.innerHTML = tfaIntro;
    // Page rechargée entre-temps : le mot de passe n'est plus en mémoire, on le demande.
    $('#wiz2faPwField').hidden = !!accountPw;
    $('#wiz2faStart').onclick = start2fa;
    $('#wiz2faPw').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); start2fa(); } };
  }
  async function start2fa() {
    const b = $('#wiz2faStart'), err = $('#wiz2faError'), pw = accountPw || $('#wiz2faPw').value;
    err.textContent = '';
    if (!pw) { err.textContent = 'Saisissez votre mot de passe.'; return $('#wiz2faPw').focus(); }
    busy(b, true);
    try {
      const r = await api('/api/account/2fa/start', 'POST', { current: pw });
      accountPw = '';
      tfaBox.replaceChildren(totpSetupForm(r, {
        cancel: reset2fa, cancelLabel: 'Retour',
        onEnabled(res) {
          tfaOn = true;
          $('#wiz2faSkip').hidden = $('#wiz2faLater').hidden = true;
          toast('Double authentification activée', 'ok');
          showCodes(tfaBox, res.codes, () => go(2), 'Continuer');
        },
      }));
    } catch (x) {
      busy(b, false);
      if (/déjà active/.test(x.message)) { tfaOn = true; toast('Double authentification déjà active', 'ok'); return leave2fa(); }   // page rechargée après activation
      err.textContent = x.message; if (!accountPw) $('#wiz2faPw').focus();
    }
  }
  $('#wiz2faSkip').onclick = leave2fa;
  reset2fa();

  /* Étape 3 : machines */
  const payload = () => {
    const d = kit.values(), key = kit.auth() === 'key';
    return { name: d.name.trim() || d.address.trim(), address: d.address.trim(), port: Number(d.port || 22), username: d.username.trim(),
      ...(kit.auth() === 'app' ? { appKey: true } : key ? { key: d.key, passphrase: d.passphrase } : { password: d.password }) };
  };
  function renderAdded() {
    $('#wizHosts').replaceChildren(...added.map(h => el('div', { className: 'wh' },
      el('span', { className: 'hico' }, icon('server')),
      el('span', { className: 'hl' }, el('span', { className: 'hn', textContent: h.name }), el('span', { className: 'hs', textContent: sub(h) })),
      el('span', { className: 'chip' + (h.tested ? ' ok' : '') }, icon(h.tested ? 'check' : 'info'), h.tested ? 'Connexion testée' : 'Non testée'))));
    $('#wizSkip').hidden = added.length > 0;
  }
  hf.onsubmit = async e => {
    e.preventDefault();
    const d = payload(), b = $('#wizAddBtn'), err = $('#wizHostError');
    err.textContent = '';
    const fp = kit.fpFor(d);
    if (fp) d.fp = fp;
    busy(b, true);
    try {
      const h = await api('/api/hosts', 'POST', d);
      added.push({ ...h, tested: !!fp });
      hf.reset(); kit.reset(); kit.setAuth(kit.auth()); renderAdded();   // même méthode pour le serveur suivant
      hf.elements.name.focus();
    } catch (x) { err.textContent = x.message; }
    busy(b, false);
  };
  async function leaveHosts() {
    const d = kit.values();
    if (!hf.hidden && d.address.trim() && !await ask({ title: 'Serveur non ajouté', detail: `${d.address.trim()} est saisi mais pas encore ajouté. Continuer sans l’ajouter ?`, ok: 'Continuer' })) return;
    go(3);
  }
  $('#wizNext').onclick = leaveHosts;
  $('#wizSkip').onclick = leaveHosts;

  /* Ou : reprendre ses serveurs d'une sauvegarde (même écran que Paramètres › Sauvegarde) */
  const modeBtns = [...W.querySelectorAll('.wiz-mode button')], restoreBox = $('#wizRestore');
  const intro = { add: $('#wizHostsIntro').textContent, restore: 'Reprenez vos serveurs, réglages et notifications d’une sauvegarde CometSSH (ou Bastion), au choix serveur par serveur.' };
  let restored = 0, restoredSettings = false, restoreReady = false;
  async function setMode(m) {
    for (const b of modeBtns) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
    hf.hidden = m !== 'add'; $('#wizHosts').hidden = m !== 'add'; restoreBox.hidden = m !== 'restore';
    $('#wizHostsIntro').textContent = intro[m];
    if (m !== 'restore' || restoreReady) return;
    restoreReady = true;
    restoreBox.replaceChildren(el('p', { className: 'help', textContent: 'Chargement…' }));
    try {
      await loadAccount();
      hosts = await api('/api/hosts');   // pour comparer la sauvegarde aux serveurs déjà ajoutés ici
      const p = restorePanel({ async onDone(r) {
        restored += (r.added || 0) + (r.updated || 0); restoredSettings ||= !!r.settings;
        if (r.notify) notifyKit = null;   // l'étape « Alertes » relira les notifications restaurées
        hosts = await api('/api/hosts').catch(() => hosts);
        $('#wizSkip').hidden = true;
      } });
      restoreBox.replaceChildren(p.httpNote, p.drop, p.picker, p.restoreBox);
    } catch (x) { restoreReady = false; restoreBox.replaceChildren(el('div', { className: 'note error' }, icon('alert'), el('span', { textContent: x.message }))); }
  }
  for (const b of modeBtns) b.onclick = () => setMode(b.dataset.mode);

  /* Étape 4 : alertes (facultatives). Vos serveurs viennent d'être ajoutés : c'est le moment d'être prévenu s'ils tombent. */
  let notifyKit = null, notifyOn = false;
  async function paintNotify() {
    const n = added.length + restored, box = $('#wizNotify');
    $('#wizNotifyIntro').textContent = (n === 1 ? 'Votre serveur peut être surveillé' : n ? `Vos ${n} serveurs peuvent être surveillés` : 'Vos serveurs peuvent être surveillés')
      + ' toutes les 5 minutes, même quand CometSSH est fermé. En cas de problème, vous êtes prévenu par e-mail, ou sur votre téléphone avec Gotify.';
    if (notifyKit) return;
    box.replaceChildren(el('p', { className: 'help', textContent: 'Chargement…' }));
    try {
      await loadAccount();
      const d = await api('/api/notify');
      notifyOn = d.enabled || d.email.enabled;
      notifyKit = notifyWizard(d);
      box.replaceChildren(notifyKit.node);
    } catch (x) { box.replaceChildren(el('div', { className: 'note error' }, icon('alert'), el('span', { textContent: x.message }))); }
  }
  $('#wizNotifyBack').onclick = () => go(2);
  $('#wizNotifySkip').onclick = () => go(4);
  $('#wizNotifyNext').onclick = async () => {
    if (!notifyKit) return go(4);
    if (!notifyKit.filled()) { toast(notifyKit.channel() === 'email' ? 'Complétez l’adresse et le mot de passe, ou choisissez « Plus tard »' : 'Indiquez l’adresse de Gotify et le jeton, ou choisissez « Plus tard »', 'info'); return notifyKit.focus(); }
    const b = $('#wizNotifyNext'); busy(b, true);
    const r = await notifyKit.save();
    busy(b, false);
    if (r) { notifyOn = true; toast(notifyKit.channel() === 'email' ? 'Alertes par e-mail activées' : 'Alertes Gotify activées', 'ok'); go(4); }
  };

  /* Étape 5 : apparence, puis tableau de bord */
  $('#wizBack').onclick = () => go(3);
  $('#wizFinish').onclick = async () => {
    const b = $('#wizFinish'); busy(b, true);
    await saveTheme(currentTheme());
    busy(b, false);
    const n = added.length + restored;
    $('#wizDoneText').textContent = (n ? `${n} serveur${n > 1 ? 's' : ''} prêt${n > 1 ? 's' : ''}` : 'Aucun serveur pour l’instant')
      + (restored ? ' (dont ' + restored + ' repris de la sauvegarde)' : '')
      + ` · thème ${themeName(currentTheme())}` + (tfaOn ? ' · double authentification active' : '') + (notifyOn ? ' · notifications actives' : '') + '.';
    paintNext(n);
    go(5);
    sessionStorage.removeItem('bastion.wizard');
  };
  // Conseils de fin, seulement ceux qui vous concernent ; chacun ouvre CometSSH sur le bon réglage.
  function paintNext(n) {
    const tips = [];
    if (location.protocol !== 'https:') tips.push(['alert', 'warn', 'Connexion non chiffrée (HTTP)', 'Définissez DOMAIN dans le .env pour passer en HTTPS derrière votre reverse proxy, ou passez par un VPN.', 'security']);
    if (!tfaOn) tips.push(['shield', 'warn', 'Activer la double authentification', 'Votre mot de passe ne suffira plus : il faudra aussi un code de votre téléphone.', 'security']);
    if (n && !notifyOn) tips.push(['bell', '', 'Être prévenu en cas de problème', 'Un e-mail ou une notification si un serveur tombe, en cas d’alerte de sécurité ou de disque plein.', 'notify']);
    if (n && !restored) tips.push(['archive', '', 'Faire une première sauvegarde', 'Un fichier chiffré de vos serveurs, pour ne jamais avoir à tout ressaisir.', 'backup']);
    if (!appStandalone()) tips.push(['monitor', '', 'Installer CometSSH en application', 'Une icône sur l’écran d’accueil ou le bureau, et une fenêtre à part.', 'device']);
    const box = $('#wizNextSteps');
    box.hidden = !tips.length;
    $('.wn-list', box).replaceChildren(...tips.slice(0, 3).map(([ico, cls, title, text, section]) =>
      el('button', { type: 'button', className: 'wn' + (cls ? ' ' + cls : ''), onclick: () => openApp(section) },
        el('span', { className: 'wn-ico' }, icon(ico)), el('span', { className: 'hl' }, el('strong', { textContent: title }), el('small', { textContent: text })), icon('chevron'))));
  }
  async function openApp(section) {
    busy($('#wizOpen'), true);
    try { await load(); if (section) openSettings(section); } catch { show('login'); }
    busy($('#wizOpen'), false);
  }
  $('#wizOpen').onclick = () => openApp();

  function start(at = 0) {
    themePicker($('#wizard'), () => {});
    renderAdded(); show('wizard'); go(at);
  }
  return { start };
})();

