/* ---------- Paramètres › Sauvegarde › Sauvegarde automatique ---------- */
// Coupée par défaut. L'utilisateur choisit tout : fréquence, heure, jour, nombre de fichiers gardés, phrase de passe.
const AB_EVERY = [['day', 'Chaque jour'], ['week', 'Chaque semaine'], ['hours', 'Toutes les X heures']];
const AB_DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const AB_HOURS = [1, 2, 3, 4, 6, 8, 12];
const abWhen = ms => new Date(ms).toLocaleString('fr', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const abSize = b => b < 1024 ? b + ' o' : b < 1048576 ? Math.round(b / 1024) + ' Ko' : (b / 1048576).toFixed(1).replace('.', ',') + ' Mo';
function abRhythm(v) {
  if (v.every === 'hours') return `toutes les ${v.hours} heure${v.hours > 1 ? 's' : ''}`;
  return (v.every === 'week' ? `chaque ${AB_DAYS[v.day - 1]}` : 'chaque jour') + ` à ${v.at.replace(':', ' h ')}`;
}

function autoBackupGroup(onRestore) {
  const box = group('Sauvegarde automatique', 'CometSSH fait lui-même une sauvegarde complète et chiffrée, au moment que vous choisissez.',
    el('p', { className: 'help', textContent: 'Chargement…' }));
  box.classList.add('ab');
  const refresh = async () => { try { paint(await api('/api/autobackup')); } catch (e) { fill(el('p', { className: 'error', textContent: e.message })); } };
  const fill = (...kids) => { while (box.children.length > 1) box.lastChild.remove(); box.append(...kids); };
  refresh();

  function paint(st) {
    const kids = [];
    if (st.enabled) {
      const last = st.last;
      kids.push(el('div', { className: 'kv' }, el('span', { textContent: 'Rythme' }), el('strong', { textContent: abRhythm(st) + ` · ${st.keep} fichier${st.keep > 1 ? 's' : ''} gardé${st.keep > 1 ? 's' : ''}` })));
      if (last) kids.push(last.ok
        ? el('div', { className: 'note ok' }, icon('check'), el('span', { textContent: `Dernière sauvegarde réussie : ${abWhen(last.at)}${last.skipped ? ' (rien n’avait changé : pas de nouveau fichier)' : ''}.` }))
        : el('div', { className: 'note error' }, icon('alert'), el('span', { textContent: `Dernière sauvegarde en échec (${abWhen(last.at)}) : ${last.error}. Nouvel essai dans une heure.` })));
      if (st.next) kids.push(el('p', { className: 'help', textContent: 'Prochaine sauvegarde : ' + abWhen(st.next) + '.' }));
      const runBtn = button('save', 'Sauvegarder maintenant', async () => {
        busy(runBtn, true);
        try { const r = await api('/api/autobackup/run', 'POST', {}); paint(r);
          toast(!r.last?.ok ? 'Sauvegarde en échec : ' + r.last?.error : r.last.skipped ? 'Rien n’a changé depuis la dernière sauvegarde' : 'Sauvegarde faite', r.last?.ok ? 'ok' : 'error'); }
        catch (e) { toast(e.message, 'error'); busy(runBtn, false); }
      });
      kids.push(el('div', { className: 'row-end' },
        button('settings', 'Modifier', () => fill(...form(st))),
        button('x', 'Couper', async () => {
          const r = await confirmIdentity({ title: 'Couper la sauvegarde automatique', ok: 'Couper', totp: acct?.totp,
            detail: 'Plus aucune sauvegarde ne sera faite. Les fichiers déjà faits restent dans data/sauvegardes.' },
            v => api('/api/autobackup', 'PUT', { ...v, enabled: false }));
          if (r && !(r instanceof Error)) { paint(r); toast('Sauvegarde automatique coupée', 'ok'); }
        }),
        runBtn));
    } else {
      kids.push(el('ul', { className: 'bullets' },
        el('li', { textContent: 'Serveurs avec leurs identifiants, réglages et notifications, dans un fichier entièrement chiffré par une phrase de passe que vous choisissez.' }),
        el('li', { textContent: 'Restaurable sur n’importe quelle installation de CometSSH avec cette phrase, même si vous perdez le fichier .env.' }),
        el('li', { textContent: 'Rien n’a changé depuis la dernière ? Pas de nouveau fichier. Un échec vous est signalé par Gotify ou e-mail, si les notifications sont réglées.' })),
        el('div', { className: 'row-end' }, button('save', 'Configurer la sauvegarde automatique', () => fill(...form(st)), 'primary')));
    }
    if (st.files.length) {
      kids.push(el('div', { className: 'ab-files' },
        el('strong', { textContent: `Fichiers dans ${st.dir} (${st.files.length})` }),
        ...st.files.map(f => el('div', { className: 'ab-file' }, icon('archive'),
          el('span', {}, el('b', { textContent: abWhen(f.at) }), el('small', { textContent: `${f.name} · ${abSize(f.size)}` })),
          iconBtn('download', 'Télécharger ' + f.name, () => {
            const a = el('a', { href: '/api/autobackup/file?name=' + encodeURIComponent(f.name), download: f.name }); a.click();
          }, 'sm'),
          iconBtn('upload', 'Restaurer ' + f.name, async () => {
            try { onRestore(await api('/api/autobackup/file?name=' + encodeURIComponent(f.name)), f.name); } catch (e) { toast(e.message, 'error'); }
          }, 'sm')))));
      kids.push(el('div', { className: 'note' }, icon('info'), el('span', { textContent: 'Ces fichiers sont sur le même disque que CometSSH : ils protègent des erreurs et des données abîmées, pas de la perte du disque. Copiez de temps en temps le dossier data/sauvegardes ailleurs (autre disque, autre machine), ou téléchargez un fichier.' })));
    }
    fill(...kids);
  }

  // Formulaire : tout est choisi par l'utilisateur ; les valeurs affichées ne sont que des propositions.
  function form(st) {
    const v = { every: st.every || 'day', at: st.at || '03:00', day: st.day || 1, hours: st.hours || 6, keep: st.keep || 7 };
    const at = el('input', { type: 'time', value: v.at, required: true, step: 60 });
    const day = el('select', {}, ...AB_DAYS.map((d, i) => el('option', { value: i + 1, textContent: d[0].toUpperCase() + d.slice(1), selected: i + 1 === v.day })));
    const hours = el('select', {}, ...AB_HOURS.map(h => el('option', { value: h, textContent: `toutes les ${h} heure${h > 1 ? 's' : ''}`, selected: h === v.hours })));
    const keep = el('input', { type: 'number', min: 1, max: 90, step: 1, value: v.keep, required: true });
    const fAt = fieldEl('Heure', at, 'Heure de votre appareil (' + Intl.DateTimeFormat().resolvedOptions().timeZone + ').');
    const fDay = fieldEl('Jour', day), fHours = fieldEl('Intervalle', hours, 'Compté à partir de la dernière sauvegarde.');
    const sync = () => { fAt.hidden = v.every === 'hours'; fDay.hidden = v.every !== 'week'; fHours.hidden = v.every !== 'hours'; };
    const every = choice('Fréquence', 'Quand faire la sauvegarde.', AB_EVERY, v.every, x => { v.every = x; sync(); });
    sync();
    const phrase = phraseFields({ min: 10 });
    const err = el('p', { className: 'error', role: 'alert' });
    const saveBtn = button('check', st.enabled ? 'Enregistrer' : 'Activer', submit, 'primary');
    async function submit() {
      err.textContent = '';
      const n = Number(keep.value);
      if (v.every !== 'hours' && !/^\d{2}:\d{2}$/.test(at.value)) { err.textContent = 'Choisissez une heure.'; return at.focus(); }
      if (!Number.isInteger(n) || n < 1 || n > 90) { err.textContent = 'Nombre de fichiers gardés : de 1 à 90.'; return keep.focus(); }
      const typed = phrase.pass.value !== '' || !st.hasPassphrase;
      if (typed) { const bad = phrase.check(); if (bad) { err.textContent = bad; return (/correspondent/.test(bad) ? phrase.pass2 : phrase.pass).focus(); } }
      const payload = { enabled: true, every: v.every, at: at.value || v.at, day: Number(day.value), hours: Number(hours.value), keep: n,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(typed && { passphrase: phrase.pass.value }) };
      const r = await confirmIdentity({ title: st.enabled ? 'Modifier la sauvegarde automatique' : 'Activer la sauvegarde automatique', ok: st.enabled ? 'Enregistrer' : 'Activer', totp: acct?.totp,
        detail: typed ? 'Vos identifiants SSH seront sauvegardés, chiffrés avec cette phrase de passe. Une première sauvegarde est faite tout de suite.' : 'Confirmez votre identité pour changer la sauvegarde automatique.' },
        v2 => api('/api/autobackup', 'PUT', { ...v2, ...payload }));
      if (r instanceof Error) { err.textContent = r.message; return; }
      if (!r) return;
      phrase.clear(); paint(r);
      toast(r.last && !r.last.ok ? 'Réglée, mais la première sauvegarde a échoué : ' + r.last.error : 'Sauvegarde automatique active', r.last && !r.last.ok ? 'error' : 'ok');
    }
    return [
      every, el('div', { className: 'set-form ab-when' }, fAt, fDay, fHours,
        fieldEl('Fichiers gardés', keep, 'Au-delà, les plus anciens sont supprimés. Seuls les fichiers de la sauvegarde automatique sont concernés.')),
      el('div', { className: 'set-form' },
        st.hasPassphrase ? el('p', { className: 'help', textContent: 'Phrase de passe : laissez vide pour garder l’actuelle.' }) : '',
        phrase.box,
        el('div', { className: 'note warn bk-keep' }, icon('key'), el('div', {},
          el('strong', { textContent: 'Gardez bien cette phrase de passe' }),
          el('p', { textContent: 'Elle seule permet de restaurer ces fichiers, en particulier sur une nouvelle installation. CometSSH la garde chiffrée pour faire les sauvegardes sans vous, mais ne vous la montrera jamais : notez-la dans un endroit sûr.' })))),
      err, el('div', { className: 'row-end' }, button('', 'Annuler', () => refresh()), saveBtn)];
  }
  return box;
}
