/* ---------- Commandes enregistrées ---------- */
// Liste gardée sur le serveur (db.settings.commands) : la même sur tous vos appareils, et dans la sauvegarde.
let savedCmds = [];
let cmdFocus = null;                                  // commande à ouvrir « Lancer » en arrivant (depuis la palette)
async function loadCommands() { savedCmds = await api('/api/commands'); return savedCmds; }
const CMD_RE = /[\x00-\x08\x0a-\x1f\x7f-\x9f]/;

function renderCommands(body) {
  const listBox = el('div', { className: 'cmd-list' });
  const formBox = el('div');
  function paint() {
    listBox.replaceChildren(...(savedCmds.length ? savedCmds.map(row) : [el('p', { className: 'help', textContent: 'Aucune commande pour l’instant. Ajoutez celles que vous tapez souvent : mise à jour du système, redémarrage d’un service, espace disque…' })]));
  }
  function row(c) {
    const r = el('div', { className: 'cmd-row' }, icon('command'),
      el('span', { className: 'cmd-txt' }, el('strong', { textContent: c.name }), el('code', { textContent: c.cmd })),
      button('bolt', 'Lancer…', () => runPanel(c, r), 'sm'),
      iconBtn('edit', 'Modifier ' + c.name, () => form(c, r), 'sm'),
      iconBtn('trash', 'Supprimer ' + c.name, async () => {
        if (!await ask({ title: 'Supprimer cette commande ?', detail: `« ${c.name} » : ${c.cmd}`, ok: 'Supprimer', danger: true })) return;
        try { savedCmds = await api('/api/commands/' + c.id, 'DELETE'); paint(); toast('Commande supprimée', 'ok'); } catch (e) { toast(e.message, 'error'); }
      }, 'sm'));
    r.dataset.id = c.id;
    return r;
  }
  // Ajout (c absent) ou modification, sous la ligne concernée.
  function form(c, after) {
    document.querySelector('.cmd-form')?.remove();
    const name = el('input', { type: 'text', maxLength: 60, value: c?.name || '', placeholder: 'Mettre à jour le système', autocomplete: 'off' });
    const cmd = el('input', { type: 'text', maxLength: 2000, value: c?.cmd || '', placeholder: 'sudo apt update && sudo apt upgrade', autocomplete: 'off', spellcheck: false, className: 'mono' });
    const err = el('p', { className: 'error', role: 'alert' });
    const ok = button('check', c ? 'Enregistrer' : 'Ajouter', async () => {
      err.textContent = '';
      if (!name.value.trim()) { err.textContent = 'Donnez un nom à la commande.'; return name.focus(); }
      if (!cmd.value.trim()) { err.textContent = 'Saisissez la commande.'; return cmd.focus(); }
      if (CMD_RE.test(cmd.value)) { err.textContent = 'Une seule ligne : enchaînez plusieurs commandes avec && ou ;'; return cmd.focus(); }
      busy(ok, true);
      try {
        savedCmds = await api(c ? '/api/commands/' + c.id : '/api/commands', c ? 'PUT' : 'POST', { name: name.value, cmd: cmd.value });
        f.remove(); paint(); toast(c ? 'Commande modifiée' : 'Commande ajoutée', 'ok');
      } catch (e) { err.textContent = e.message; busy(ok, false); }
    }, 'primary');
    const f = el('div', { className: 'set-form cmd-form' },
      fieldEl('Nom', name), fieldEl('Commande', cmd, 'Une ligne. Dans un terminal, elle est tapée sans être lancée : vous appuyez vous-même sur Entrée.'),
      err, el('div', { className: 'row-end' }, button('', 'Annuler', () => f.remove()), ok));
    f.onkeydown = e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); ok.click(); } };
    (after ? after.after(f) : formBox.replaceChildren(f));
    name.focus();
  }
  // Lancer sur plusieurs serveurs : choix des serveurs (aucun d'office), mot de passe, puis le résultat de chacun.
  function runPanel(c, after) {
    document.querySelector('.cmd-run')?.remove();
    const ready = hosts.filter(h => h.fp);
    const panel = el('div', { className: 'set-form cmd-run' });
    if (!ready.length) { panel.append(el('div', { className: 'note' }, icon('info'), el('span', { textContent: 'Aucun serveur prêt : ajoutez un serveur et confirmez son empreinte d’abord.' }))); after.after(panel); return; }
    const picker = hostPicker(ready, () => sync(), { startEmpty: true });
    const go = button('bolt', 'Lancer', launch, 'primary');
    const out = el('div', { className: 'cmd-results' });
    const sync = () => { const n = picker.selected().length; go.disabled = !n; go.lastChild.textContent = n ? `Lancer sur ${plural(n, 'serveur')}` : 'Lancer'; };
    panel.append(
      el('p', { className: 'help' }, 'Lancer ', el('code', { textContent: c.cmd }), ' sur :'),
      picker,
      el('div', { className: 'note' }, icon('info'), el('span', { textContent: 'Sans terminal, et arrêtée au bout de 55 secondes : une commande qui pose une question, demande un mot de passe (sudo) ou dure longtemps est à lancer plutôt dans un terminal.' })),
      el('div', { className: 'row-end' }, button('', 'Fermer', () => panel.remove()), go), out);
    after.after(panel); picker.paint();
    if (picker.querySelector('.hp-toggle')?.textContent === 'Choisir…') picker.querySelector('.hp-toggle').click();
    async function launch() {
      const ids = picker.selected();
      const r = await confirmIdentity({ title: 'Lancer une commande', ok: 'Lancer', totp: acct?.totp,
        detail: `« ${c.name} » sera lancée sur ${plural(ids.length, 'serveur')}, avec les identifiants enregistrés.` },
        v => { out.replaceChildren(el('div', { className: 'note wait' }, icon('activity'), el('span', { textContent: 'Commande en cours…' }))); return api(`/api/commands/${c.id}/run`, 'POST', { ...v, hostIds: ids }); });
      if (r instanceof Error) { out.replaceChildren(el('p', { className: 'error', textContent: r.message })); return; }
      if (!r) { out.replaceChildren(); return; }
      const ok = r.results.filter(x => x.ok).length;
      out.replaceChildren(el('p', { className: 'cmd-sum', textContent: `${ok} réussie${ok > 1 ? 's' : ''} sur ${r.results.length}` }),
        ...r.results.map(x => {
          const st = x.ok ? 'ok' : 'error';
          const d = el('details', { className: 'cmd-res ' + st, open: !x.ok || r.results.length === 1 },
            el('summary', {}, icon(x.ok ? 'check' : 'alert'), el('strong', { textContent: x.name }),
              el('small', { textContent: x.error ? x.error : `code de sortie ${x.code}${x.ms != null ? ` · ${(x.ms / 1000).toFixed(1).replace('.', ',')} s` : ''}` })),
            x.hint ? el('div', { className: 'note warn' }, icon('key'), el('span', { textContent: x.hint })) : '',
            x.output ? el('pre', { className: 'cmd-out', textContent: x.output + (x.truncated ? '\n… (sortie coupée à 64 Ko)' : '') }) : el('p', { className: 'help', textContent: x.error ? '' : 'Aucune sortie.' }));
          return d;
        }));
    }
  }
  body.append(
    group('Vos commandes', 'Dans un terminal : bouton « Commandes enregistrées » de l’onglet, ou Ctrl K puis le nom de la commande. Elle est tapée pour vous, sans être lancée : vous appuyez sur Entrée.',
      listBox, formBox, el('div', { className: 'row-end' }, button('plus', 'Ajouter une commande', () => form(null, null), 'primary'))));
  paint();
  if (cmdFocus) { const c = savedCmds.find(x => x.id === cmdFocus), r = c && listBox.querySelector(`[data-id="${c.id}"]`); cmdFocus = null; if (r) runPanel(c, r); }
}
