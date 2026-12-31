'use strict';
/* Sauvegarde et restauration : machines, identifiants et réglages, au choix.
   Le fichier est du JSON lisible. Les identifiants (mots de passe, clés) n'y figurent que si on le demande,
   et alors chiffrés avec une phrase de passe choisie à l'export : le fichier reste utilisable sur une autre
   installation (autre MASTER_KEY) et inutile à qui le trouverait sans la phrase. Le compte administrateur
   (mot de passe, 2FA) n'est jamais exporté. Export et restauration demandent le mot de passe et le code 2FA.
   Option « Chiffrer tout le fichier » : tout le contenu (serveurs, adresses, réglages) est chiffré avec la même phrase ;
   seuls le format et la date restent lisibles. POST /api/backup/open le déchiffre avant la restauration.
   Clé CometSSH : si un serveur exporté avec ses identifiants l'utilise, elle part avec eux (entrée APP_KEY des identifiants
   chiffrés), pour que ces serveurs marchent encore après une restauration sur une autre installation.
   Notifications (include.notify) : réglages Gotify, e-mail et évènements ; le jeton Gotify et le mot de passe e-mail ne
   partent que si le fichier a une phrase de passe (notifySecrets, chiffrés avec elle). */
const crypto = require('crypto');
const { db, save, sealHost, unsealHost, audit, findHost, hostChanged } = require('../store');
const { FP, hostFields, secretFields, hasCredential, sameTarget } = require('../ssh');
const auth = require('../auth');
const appkey = require('../appkey');
const { confirmed } = require('../confirm');
const { SETTINGS, OPEN_MODES } = require('./settings');
const { rdpHostFields, vncHostFields } = require('./hosts');
const { cleanLook } = require('../look');
const { validId } = require('../util');
const notifyRoutes = require('./notify');
const notify = require('../notify');
const monitor = require('../monitor');

const FORMAT = 'cometssh-sauvegarde', VERSION = 1, PASS_MIN = 10, MAX_HOSTS = 1000;
// Sauvegardes faites avant le changement de nom (Bastion → CometSSH) : toujours acceptées.
const knownFormat = f => f?.format === FORMAT || f?.format === 'bastion-sauvegarde';
const APP_KEY = '_cometssh_key';   // entrée réservée dans les identifiants (les autres sont des ids de serveurs)
// Mêmes réglages scrypt que auth.js (N=2^15, r=8, p=3) ; les sauvegardes faites avant (p=1) restent lisibles.
const KDF = { N: 2 ** 15, r: 8, p: 3 }, KDF_OLD = { N: 2 ** 15, r: 8, p: 1 };
const derive = (pass, salt, mayRefuse = true, kdf = KDF) => auth.scrypt(pass, salt, mayRefuse, kdf);

async function encrypt(obj, pass) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), key = await derive(pass, salt, false, KDF);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj)), c.final()]);
  return { kdf: 'scrypt', N: KDF.N, r: KDF.r, p: KDF.p, cipher: 'aes-256-gcm',
    salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
async function decrypt(box, pass) {
  const kdf = box?.kdf === 'scrypt' && box.cipher === 'aes-256-gcm' && box.N === KDF.N && box.r === KDF.r
    ? (box.p === KDF.p ? KDF : box.p === KDF_OLD.p ? KDF_OLD : null) : null;
  if (!kdf || typeof box.salt !== 'string' || typeof box.iv !== 'string' || typeof box.tag !== 'string' || typeof box.data !== 'string') throw new Error('format');
  const salt = Buffer.from(box.salt, 'base64'), iv = Buffer.from(box.iv, 'base64'), tag = Buffer.from(box.tag, 'base64');
  if (salt.length < 8 || iv.length !== 12 || tag.length !== 16) throw new Error('format');
  const key = await derive(pass, salt, true, kdf);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  d.setAuthTag(tag);
  try { return JSON.parse(Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()])); }
  catch { return null; }                                   // phrase de passe incorrecte (ou fichier altéré)
}
// Contenu d'une sauvegarde (export manuel et sauvegarde automatique). chosen : serveurs à inclure, ou null.
// content : le contenu en clair avant chiffrement (pour reconnaître une sauvegarde automatique identique à la précédente).
async function build({ chosen, settings, notifyView, withSecrets, sealAll, passphrase }, content = {}) {
  const out = { format: FORMAT, version: VERSION, createdAt: new Date().toISOString() };
  if (settings) out.settings = Object.fromEntries(Object.keys(SETTINGS).filter(k => db.settings[k] !== undefined)
    .map(k => [k, SETTINGS[k].export ? SETTINGS[k].export() : db.settings[k]]).filter(([, v]) => v !== undefined));
  if (chosen) {
    out.hosts = chosen.map(h => ({
      id: h.id, name: h.name, group: h.group || '', address: h.address, port: h.port, username: h.username,
      ...(h.kind === 'rdp' && { kind: 'rdp', ...(h.domain && { domain: h.domain }) }),
      ...(h.kind === 'vnc' && { kind: 'vnc' }),
      ...(h.mac && { mac: h.mac }), ...(h.wolBroadcast && { wolBroadcast: h.wolBroadcast }),
      ...(h.fp && { fp: h.fp }), ...(h.open && { open: h.open }), ...(h.look && { look: h.look }),
    }));
    if (withSecrets) {
      const secrets = Object.fromEntries(chosen.map(h => { try { return [h.id, unsealHost(h)]; } catch { return [h.id, {}]; } }));
      if (chosen.some(appkey.usesAppKey) && db.appKey) secrets[APP_KEY] = appkey.exportKey();
      content.secrets = secrets;
      out.secrets = await encrypt(secrets, passphrase);
    }
  }
  if (notifyView) {
    out.notify = notifyView;
    const s = notifyRoutes.backupSecrets();
    if ((withSecrets || sealAll) && Object.keys(s).length) { content.notifySecrets = s; out.notifySecrets = await encrypt(s, passphrase); }
  }
  for (const k of ['settings', 'hosts', 'notify']) if (out[k] !== undefined) content[k] = out[k];
  if (sealAll) {
    const { format, version, createdAt, ...inner } = out;
    for (const k of Object.keys(inner)) delete out[k];
    out.sealed = await encrypt(inner, passphrase);
  }
  return out;
}
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

module.exports = router => {
  router.post('/api/backup/export', async ctx => {
    const { req, send, body } = ctx, inc = body.include || {};
    const withSecrets = !!(inc.hosts && inc.secrets), sealAll = body.encryptAll === true;
    const notifyView = inc.notify ? notifyRoutes.backupView() : null;
    if (!inc.hosts && !inc.settings && !notifyView) return send(400, { error: 'Choisissez au moins un élément à sauvegarder' });
    if ((withSecrets || sealAll) && (typeof body.passphrase !== 'string' || body.passphrase.length < PASS_MIN))
      return send(400, { error: `Phrase de passe : ${PASS_MIN} caractères minimum`, field: 'passphrase' });
    // Serveurs choisis (include.hostIds) ; absent = tous, comme avant.
    const ids = Array.isArray(inc.hostIds) ? new Set(inc.hostIds.filter(x => typeof x === 'string')) : null;
    const chosen = ids ? db.hosts.filter(h => ids.has(h.id)) : db.hosts;
    if (inc.hosts && !chosen.length && !inc.settings && !notifyView) return send(400, { error: 'Choisissez au moins un serveur' });
    if (!await confirmed(ctx)) return;
    const out = await build({ chosen: inc.hosts ? chosen : null, settings: !!inc.settings, notifyView, withSecrets, sealAll, passphrase: body.passphrase });
    audit(req, sealAll ? 'sauvegarde chiffrée exportée' : 'sauvegarde exportée', [inc.hosts && plural(chosen.length, 'serveur') + (ids && chosen.length < db.hosts.length ? ` sur ${db.hosts.length}` : '') + (withSecrets ? ' avec identifiants' : ''), inc.settings && 'réglages', notifyView && 'notifications'].filter(Boolean).join(', '));
    send(200, out);
  });

  // Fichier entièrement chiffré : déchiffré ici avec sa phrase, puis restauré comme un fichier ordinaire.
  router.post('/api/backup/open', async ({ req, send, body, attempt, failed, succeeded }) => {
    const file = body.file;
    if (!knownFormat(file) || !file.sealed) return send(400, { error: 'Ce fichier n’est pas une sauvegarde chiffrée de CometSSH' });
    if (!Number.isInteger(file.version) || file.version > VERSION) return send(400, { error: 'Sauvegarde faite par une version plus récente de CometSSH : mettez CometSSH à jour' });
    if (typeof body.passphrase !== 'string' || !body.passphrase) return send(400, { error: 'Saisissez la phrase de passe de la sauvegarde', field: 'passphrase' });
    if (!attempt()) return send(429, { error: 'Trop d’essais, réessayez dans 15 minutes' });   // compté avant le calcul
    let content;
    try { content = await decrypt(file.sealed, body.passphrase); }
    catch (e) { succeeded(); return e.busy ? send(503, { error: e.message }) : send(400, { error: 'Fichier chiffré illisible' }); }
    if (!content || typeof content !== 'object') { failed(); audit(req, 'phrase de sauvegarde refusée'); return send(400, { error: 'Phrase de passe incorrecte', field: 'passphrase' }); }
    succeeded();
    send(200, { ...content, format: FORMAT, version: file.version, createdAt: file.createdAt });
  }, { maxBody: 12 * 1024 * 1024 });

  router.post('/api/backup/restore', async ctx => {
    const { req, send, body } = ctx, file = body.file, what = body.restore || {};
    if (!knownFormat(file)) return send(400, { error: 'Ce fichier n’est pas une sauvegarde de CometSSH' });
    if (!Number.isInteger(file.version) || file.version > VERSION) return send(400, { error: 'Sauvegarde faite par une version plus récente de CometSSH : mettez CometSSH à jour' });
    const doHosts = !!what.hosts && Array.isArray(file.hosts), doSettings = !!what.settings && file.settings && typeof file.settings === 'object';
    const doNotify = !!what.notify && file.notify !== undefined;
    if (!doHosts && !doSettings && !doNotify) return send(400, { error: 'Choisissez au moins un élément à restaurer' });
    if (doNotify) {   // vérifiés dès maintenant (sans jeton ni mot de passe) : un fichier invalide ne demande même pas l'identité
      const pre = notifyRoutes.fromBackup(file.notify);
      if (pre.error) return send(400, { error: pre.error });
    }
    if (doHosts && Array.isArray(body.pick) && !body.pick.length && !doSettings && !doNotify) return send(400, { error: 'Choisissez au moins un serveur à restaurer' });
    // Tout est vérifié avant de modifier quoi que ce soit : une sauvegarde invalide ne laisse rien à moitié fait.
    let settings = {};
    if (doSettings) {
      for (const [k, v] of Object.entries(file.settings)) if (SETTINGS[k]?.ok(v)) settings[k] = SETTINGS[k].clean ? SETTINGS[k].clean(v) : v;
    }
    let incoming = [], fileKey = null;
    if (doHosts) {
      if (file.hosts.length > MAX_HOSTS) return send(400, { error: 'Trop de serveurs dans ce fichier' });
      for (const [i, h] of file.hosts.entries()) {
        const isRdp = h && typeof h === 'object' && h.kind === 'rdp';
        const isVnc = h && typeof h === 'object' && h.kind === 'vnc';
        const fields = h && typeof h === 'object' && (isRdp ? rdpHostFields(h) : isVnc ? vncHostFields(h) : hostFields(h));
        if (!fields) return send(400, { error: `Serveur n° ${i + 1} invalide dans le fichier` });
        incoming.push({ i, ref: validId(h.id) ? h.id : null,   // identifiant repris seulement s'il est au format habituel (F1)
           fields, fp: !isRdp && !isVnc && FP.test(h.fp) ? h.fp : undefined, open: OPEN_MODES.includes(h.open) ? h.open : undefined, look: cleanLook(h.look) || undefined, secret: {} });
      }
    }
    // Phrase de passe : pour les identifiants des serveurs et/ou le jeton et le mot de passe des notifications.
    const needPass = (doHosts && file.secrets) || (doNotify && file.notifySecrets);
    if (needPass && (typeof body.passphrase !== 'string' || !body.passphrase)) return send(400, { error: 'Saisissez la phrase de passe de la sauvegarde', field: 'passphrase' });
    if (!await confirmed(ctx)) return;
    let notifyPatch = null;
    if (doNotify) {
      let ns = {};
      if (file.notifySecrets) {
        try { ns = await decrypt(file.notifySecrets, body.passphrase); }
        catch (e) { return e.busy ? send(503, { error: e.message }) : send(400, { error: 'Jeton et mot de passe des notifications illisibles dans ce fichier' }); }
        if (!ns) { ctx.failed(); return send(400, { error: 'Phrase de passe incorrecte', field: 'passphrase' }); }
      }
      const r = notifyRoutes.fromBackup(file.notify, ns);
      if (r.error) return send(400, { error: r.error });
      notifyPatch = r.patch;
    }
    if (doHosts && file.secrets) {
      let secrets;
      try { secrets = await decrypt(file.secrets, body.passphrase); }
      catch (e) { return e.busy ? send(503, { error: e.message }) : send(400, { error: 'Identifiants illisibles dans ce fichier' }); }
      if (!secrets) { ctx.failed(); return send(400, { error: 'Phrase de passe incorrecte', field: 'passphrase' }); }
      try { for (const h of incoming) if (h.ref && h.ref !== APP_KEY && secrets[h.ref]) h.secret = secretFields(secrets[h.ref]); }
      catch { return send(400, { error: 'Identifiants invalides dans ce fichier' }); }
      if (secrets[APP_KEY] && appkey.validKey(secrets[APP_KEY])) fileKey = secrets[APP_KEY];
    }

    // Serveurs cochés un par un (body.pick : positions dans le fichier). Un serveur coché déjà présent est mis à jour ;
    // les autres sont ignorés. Sans liste : modes d'origine (ajouter / mettre à jour / remplacer), pour les anciens clients.
    const pick = Array.isArray(body.pick) ? new Set(body.pick.filter(Number.isInteger)) : null;
    const result = { added: 0, updated: 0, skipped: 0, removed: 0, incomplete: 0, settings: Object.keys(settings).length };
    /* Clé CometSSH du fichier : reprise si celle d'ici n'existe pas ou ne sert à aucun serveur gardé (sinon on garderait
       des serveurs qui marchent avec la clé d'ici). Dans ce dernier cas, les serveurs restaurés qui l'utilisent devront
       recevoir la clé d'ici : result.appKeyKept le signale. */
    const keepsLocal = h => !(body.mode === 'replace' && doHosts) && appkey.usesAppKey(h);
    const takeFileKey = fileKey && (!db.appKey || db.appKey.public === fileKey.public || !db.hosts.some(keepsLocal));
    let needFileKey = false;   // au moins un serveur restauré l'utilise
    if (doHosts) {
      if (body.mode === 'replace') {
        for (const h of db.hosts) hostChanged(h.id);
        result.removed = db.hosts.length; db.hosts.length = 0;
      }
      for (const h of incoming) {
        if (pick && !pick.has(h.i)) { result.skipped++; continue; }
        const kind = h.fields.kind || 'ssh';
        const isDesktop = kind === 'rdp' || kind === 'vnc';
        const has = kind === 'rdp' ? !!h.secret.rdpPassword : kind === 'vnc' ? !!h.secret.vncPassword : hasCredential(h.secret);
        if (!isDesktop && h.secret.appKey && fileKey) { if (takeFileKey) needFileKey = true; else result.appKeyKept = (result.appKeyKept || 0) + 1; }
        const existing = db.hosts.find(x => (x.kind || 'ssh') === kind && sameTarget(x, h.fields));
        if (existing) {
          // Déjà là : on ne remplace ses identifiants que si le fichier en apporte.
          if (body.mode !== 'update' && !pick) { result.skipped++; continue; }
          hostChanged(existing.id);
          delete existing.mac; delete existing.wolBroadcast;
          Object.assign(existing, h.fields, has ? { secret: sealHost(existing.id, h.secret) } : {});
          if (h.fp) existing.fp = h.fp;
          if (h.open) existing.open = h.open; else delete existing.open;
          if (h.look) existing.look = h.look; else delete existing.look;
          result.updated++;
          continue;
        }
        const id = h.ref && !findHost(h.ref) ? h.ref : crypto.randomUUID();
        db.hosts.push({ id, ...h.fields, ...(h.fp && { fp: h.fp }), ...(h.open && { open: h.open }), ...(h.look && { look: h.look }), secret: sealHost(id, h.secret) });
        result.added++;
        if (!isDesktop && !has) result.incomplete++;
      }
    }
    if (needFileKey && db.appKey?.public !== fileKey.public) {
      appkey.install(fileKey.public, fileKey.private, typeof fileKey.createdAt === 'string' && !isNaN(Date.parse(fileKey.createdAt)) ? fileKey.createdAt : undefined);
      result.appKeyImported = appkey.fingerprint(fileKey.public);   // signalée : à comparer avec celle de vos serveurs (F2)
    }
    // Réglages qui s'installent (fond d'écran : écriture du fichier) ; les autres sont copiés tels quels.
    for (const [k, v] of Object.entries(settings)) if (SETTINGS[k].apply) { try { SETTINGS[k].apply(v); } catch (err) { console.error(`Restauration de ${k} :`, err.message); } delete settings[k]; }
    Object.assign(db.settings, settings);
    if (notifyPatch) {
      notify.setConfig(notifyPatch);
      result.notify = true;
      result.notifyMissing = notifyRoutes.missingSecrets();
    }
    save();
    if (notifyPatch) monitor.kick();
    audit(req, 'sauvegarde restaurée', [doHosts && `${result.added} ajoutée(s), ${result.updated} mise(s) à jour, ${result.skipped} ignorée(s)${result.removed ? `, ${result.removed} remplacée(s)` : ''}`,
      result.settings && 'réglages', result.notify && 'notifications'].filter(Boolean).join(', '));
    send(200, result);
  }, { maxBody: 12 * 1024 * 1024 });
};

Object.assign(module.exports, { build, encrypt, decrypt, PASS_MIN });
