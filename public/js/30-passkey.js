/* ---------- Passkeys (WebAuthn / FIDO2) ---------- */
let passkeysAvailable = false;

function passkeySupported() {
  return !!(window.PublicKeyCredential && navigator.credentials?.create && navigator.credentials?.get);
}

function b64uToBuf(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob((str + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

function bufToB64u(buf) {
  const arr = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function loginWithPasskey() {
  const btn = $('#loginPasskeyBtn');
  if (!btn || btn.disabled) return;
  busy(btn, true);
  $('#loginError').textContent = '';
  try {
    const start = await api('/api/login/passkey/start', 'POST', {});
    const opts = start.options;
    const publicKey = {
      ...opts,
      challenge: b64uToBuf(opts.challenge),
      ...(opts.allowCredentials ? {
        allowCredentials: opts.allowCredentials.map(c => ({ ...c, id: b64uToBuf(c.id) })),
      } : {}),
    };
    const cred = await navigator.credentials.get({ publicKey });
    if (!cred) throw new Error('Authentification annulée');
    const payload = {
      id: cred.id,
      rawId: bufToB64u(cred.rawId),
      type: cred.type,
      response: {
        clientDataJSON: bufToB64u(cred.response.clientDataJSON),
        authenticatorData: bufToB64u(cred.response.authenticatorData),
        signature: bufToB64u(cred.response.signature),
        ...(cred.response.userHandle ? { userHandle: bufToB64u(cred.response.userHandle) } : {}),
      },
      clientExtensionResults: cred.getClientExtensionResults?.() || {},
      ...(cred.authenticatorAttachment ? { authenticatorAttachment: cred.authenticatorAttachment } : {}),
    };
    const r = await api('/api/login/passkey/finish', 'POST', { challengeId: start.challengeId, response: payload });
    await load();
    if (r?.locked) toast(`Compte verrouillé pour les nouveaux appareils après ${r.locked.n} essais ratés. Paramètres › Sécurité pour le débloquer.`, 'error', { sticky: true });
  } catch (err) {
    const msg = err?.name === 'NotAllowedError' ? 'Authentification annulée ou expirée.' : (err?.message || 'Connexion par passkey échouée');
    $('#loginError').textContent = msg;
  }
  busy(btn, false);
}

$('#loginPasskeyBtn')?.addEventListener('click', loginWithPasskey);

async function addPasskeyFlow() {
  if (!passkeySupported()) return toast('Votre navigateur ne prend pas en charge les passkeys', 'error');
  const defaultLabel = typeof device === 'function' ? device(navigator.userAgent).label : 'Cet appareil';
  const label = prompt('Nom de cette passkey (ex. MacBook Touch ID, iPhone Face ID) :', defaultLabel);
  if (label === null) return;
  const start = await confirmIdentity(
    { title: 'Ajouter une passkey', detail: 'Confirmez votre identité avant d’enregistrer une nouvelle clé d’accès.', ok: 'Continuer', totp: acct?.totp },
    v => api('/api/account/passkeys/start', 'POST', v)
  );
  if (!start?.options) return;
  try {
    const opts = start.options;
    const publicKey = {
      ...opts,
      challenge: b64uToBuf(opts.challenge),
      user: { ...opts.user, id: b64uToBuf(opts.user.id) },
      ...(opts.excludeCredentials ? {
        excludeCredentials: opts.excludeCredentials.map(c => ({ ...c, id: b64uToBuf(c.id) })),
      } : {}),
    };
    const cred = await navigator.credentials.create({ publicKey });
    if (!cred) return;
    const payload = {
      id: cred.id,
      rawId: bufToB64u(cred.rawId),
      type: cred.type,
      response: {
        clientDataJSON: bufToB64u(cred.response.clientDataJSON),
        attestationObject: bufToB64u(cred.response.attestationObject),
        ...(cred.response.getTransports ? { transports: cred.response.getTransports() } : {}),
      },
      clientExtensionResults: cred.getClientExtensionResults?.() || {},
      ...(cred.authenticatorAttachment ? { authenticatorAttachment: cred.authenticatorAttachment } : {}),
    };
    await api('/api/account/passkeys/finish', 'POST', { name: label.trim() || defaultLabel, response: payload });
    passkeysAvailable = true;
    toast('Passkey enregistrée', 'ok');
    if (typeof showSection === 'function') showSection('security');
  } catch (err) {
    if (err?.name === 'NotAllowedError') return toast('Enregistrement annulé', 'info');
    toast(err?.message || 'Impossible d’enregistrer la passkey', 'error');
  }
}

async function removePasskeyFlow(pk) {
  const r = await confirmIdentity(
    { title: `Supprimer la passkey « ${pk.name} » ?`, detail: 'Cet appareil ne pourra plus se connecter sans mot de passe.', ok: 'Supprimer', danger: true, totp: acct?.totp },
    v => api('/api/account/passkeys/remove', 'POST', { id: pk.id, ...v })
  );
  if (r) {
    toast('Passkey supprimée', 'info');
    if (typeof showSection === 'function') showSection('security');
  }
}
