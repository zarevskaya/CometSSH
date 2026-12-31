/* ---------- Démarrage ---------- */
(async () => {
  const st = await fetch('/api/status').then(r => r.json()).catch(() => ({}));
  if (st.theme) applyTheme(st.theme);
  if (st.loginTheme) applyLoginTheme(st.loginTheme);
  if (st.ambiance) applyAmbiance(st.ambiance);
  if (st.uiMode) applyMode(st.uiMode);
  if (st.densite) applyDensity(st.densite);
  if (st.transparence !== undefined) applyGlass(st.transparence);
  if (st.transparenceConnexion !== undefined) applyLoginGlass(st.transparenceConnexion);
  if (st.animation) applyFx(st.animation);
  if (st.loginAnimation) applyLoginFx(st.loginAnimation);
  applyBrand({ appName: st.appName || '', subtitle: st.subtitle || '' });
  applyFond({ sombre: st.fondSombre ?? 30, flou: st.fondFlou ?? 0 });
  applyLoginFond({ img: st.fondConnexion || null, sombre: st.loginFondSombre ?? 30, flou: st.loginFondFlou ?? 0 });
  if ('glow' in st) applyGlow(st.glow);
  if (st.surface) applySurface(st.surface);
  if (st.bgPreset) applyBgPreset(st.bgPreset);
  if (st.loginBgPreset) applyLoginBgPreset(st.loginBgPreset);
  if (st.itemColor) applyItemColor(st.itemColor);
  if (st.progress) applyProgress(st.progress);
  if (typeof rdpAvailable !== 'undefined') rdpAvailable = !!st.rdpAvailable;
  if (typeof passkeysAvailable !== 'undefined') passkeysAvailable = !!st.passkeys;
  loginMode = st.mode || 'password';
  if (st.setup) return wizard.start(0);
  if (!st.loggedIn) { sessionStorage.removeItem('bastion.wizard'); return show('login'); }
  // Rechargement en plein assistant : on reprend là où on en était (le compte existe déjà)
  const resume = Number(sessionStorage.getItem('bastion.wizard'));
  if (resume >= 1 && resume <= 3) return wizard.start(resume);
  load().catch(() => show('login'));
})();
