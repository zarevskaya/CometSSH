/* ---------- Animations de fond ----------
   Six choix (Paramètres › Apparence), enregistrés sur le serveur : ciel étoilé (celui d'origine), réseau, aurore, lucioles,
   pluie de caractères, ou aucune. Un seul moteur pour la page de connexion (version pleine, ci-dessous : sky)
   et pour l'arrière de l'application (version légère, 19-poussiere.js). Toutes prennent la couleur d'accent.
   Une scène = fonction (largeur, hauteur, options) → { draw(ctx, t, dt) } ; dt = 0 : image fixe (animations réduites). */
const FX_LIST = [
  ['ciel', 'Ciel étoilé', 'Étoiles qui scintillent et étoiles filantes : l’animation d’origine.'],
  ['halo', 'Halo', 'Reflets doux aux couleurs du thème qui respirent lentement.'],
  ['aurore', 'Aurore', 'De grands voiles de couleur qui ondulent lentement.'],
  ['vagues', 'Vagues', 'Des bandes de lumière qui glissent en biais.'],
  ['grille', 'Grille', 'Une grille fine qui défile doucement en perspective.'],
  ['reseau', 'Réseau / Particules', 'Des points qui dérivent et se relient entre eux, comme des machines connectées.'],
  ['lucioles', 'Lucioles', 'De petites lumières qui montent et clignotent doucement.'],
  ['pluie', 'Pluie de caractères', 'Des colonnes de caractères qui tombent, façon terminal.'],
  ['prisme', 'Prisme', 'Faisceaux lumineux doux qui balaient en diagonale.'],
  ['neige', 'Neige', 'Flocons légers qui tombent et dérivent doucement.'],
  ['aucune', 'Aucune', 'Fond fixe, sans mouvement.'],
];
const fxValid = id => FX_LIST.some(([k]) => k === id);
let fxChoice = fxValid(store.get('anim')) ? store.get('anim') : 'ciel';
let loginFxChoice = fxValid(store.get('loginAnim')) ? store.get('loginAnim') : 'meme';
const loginFxEffective = () => loginFxChoice === 'meme' ? fxChoice : loginFxChoice;
// Couleurs du moment : ambiance du thème (découplée de la surcharge d'accent), blanc cassé, bleu pâle.
const fxPalette = () => {
  const isLight = document.documentElement.dataset.mode === 'light';
  const cs = getComputedStyle(document.documentElement);
  const acc = cs.getPropertyValue(isLight ? '--amb-rgb' : '--amb2-rgb').trim()
    || cs.getPropertyValue(isLight ? '--acc-rgb' : '--acc2-rgb').trim()
    || '159,211,185';
  return { acc, white: isLight ? '30,41,59' : '236,238,240', blue: isLight ? '51,65,85' : '205,220,240' };
};
const rnd = (a, b) => a + Math.random() * (b - a);

const FX = {
  ciel(w, h, o) {
    const P = o.light
      ? { div: 16000, max: 90, drift: .0022, a0: .10, a1: .38, meteor: 20000, ma: .4, len: 70, lenv: 40, lw: 1.1, halo: .1, z: .6, kinds: ['white', 'white', 'acc', 'acc', 'blue'] }
      : { div: 7000, max: 260, drift: .0035, a0: .18, a1: .7, meteor: 6500, ma: .75, len: 110, lenv: 60, lw: 1.3, halo: .12, z: .55, kinds: ['white', 'white', 'white', 'acc', 'blue'] };
    const stars = Array.from({ length: Math.min(P.max, Math.round(w * h / P.div)) }, () => ({
      x: Math.random() * w, y: Math.random() * h,
      z: Math.random() ** 2,                          // profondeur : la plupart des étoiles sont lointaines
      r: .35 + Math.random() * .9, phase: Math.random() * 6.3, speed: .3 + Math.random() * 1.2, kind: P.kinds[Math.random() * P.kinds.length | 0],
    }));
    let meteors = [];
    return { draw(ctx, t, dt) {
      const pal = o.pal, glow = o.glow();
      for (const s of stars) {
        s.x -= dt * P.drift * (.15 + s.z);            // dérive lente, plus rapide au premier plan
        if (s.x < -2) { s.x = w + 2; s.y = Math.random() * h; }
        const a = (P.a0 + P.a1 * s.z) * (.55 + .45 * Math.sin(t * .001 * s.speed + s.phase)), r = s.r * (.6 + s.z * .8), c = pal[s.kind];
        if (s.z > P.z && glow) { ctx.fillStyle = `rgba(${c},${a * P.halo})`; ctx.beginPath(); ctx.arc(s.x, s.y, r * 4, 0, 6.3); ctx.fill(); }
        ctx.fillStyle = `rgba(${c},${a})`; ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, 6.3); ctx.fill();
      }
      if (dt && Math.random() < dt / P.meteor) {     // étoile filante
        const speed = .45 + Math.random() * .3, angle = .35 + Math.random() * .3;
        meteors.push({ x: w * (.3 + Math.random() * .8), y: h * Math.random() * .45, vx: -Math.cos(angle) * speed, vy: Math.sin(angle) * speed, age: 0, life: 900 + Math.random() * 600 });
      }
      for (const m of meteors) {
        m.age += dt;
        const p = m.age / m.life, a = Math.sin(Math.PI * p) * P.ma, n = Math.hypot(m.vx, m.vy);
        const x = m.x + m.vx * m.age, y = m.y + m.vy * m.age, len = P.len + P.lenv * Math.sin(Math.PI * p);
        const tx = x - m.vx / n * len, ty = y - m.vy / n * len, g = ctx.createLinearGradient(x, y, tx, ty);
        g.addColorStop(0, `rgba(240,244,246,${a})`); g.addColorStop(.3, `rgba(${pal.acc},${a * .45})`); g.addColorStop(1, `rgba(${pal.acc},0)`);
        ctx.strokeStyle = g; ctx.lineWidth = P.lw; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
      }
      meteors = meteors.filter(m => m.age < m.life);
    } };
  },

  // Des nœuds qui dérivent ; deux nœuds proches sont reliés, d'autant plus nettement qu'ils sont proches.
  reseau(w, h, o) {
    const L = o.light, D = L ? 120 : 150;
    const nodes = Array.from({ length: Math.min(L ? 45 : 85, Math.max(12, Math.round(w * h / (L ? 26000 : 14000)))) }, () => {
      const a = Math.random() * 6.3, v = rnd(.006, .022);
      return { x: Math.random() * w, y: Math.random() * h, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: rnd(1, 2.1), ph: Math.random() * 6.3 };
    });
    return { draw(ctx, t, dt) {
      const pal = o.pal;
      for (const p of nodes) {
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.x < -20) p.x = w + 20; else if (p.x > w + 20) p.x = -20;
        if (p.y < -20) p.y = h + 20; else if (p.y > h + 20) p.y = -20;
      }
      ctx.lineWidth = 1;
      for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d > D) continue;
        ctx.strokeStyle = `rgba(${pal.acc},${(1 - d / D) * (L ? .16 : .3)})`;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      for (const p of nodes) {
        const a = (L ? .35 : .7) * (.7 + .3 * Math.sin(t * .0015 + p.ph));
        if (o.glow()) { ctx.fillStyle = `rgba(${pal.acc},${a * .18})`; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 4, 0, 6.3); ctx.fill(); }
        ctx.fillStyle = `rgba(${pal.white},${a})`; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.3); ctx.fill();
      }
    } };
  },

  // Grands voiles ondulants : chaque voile est une bande dont le bord suit deux ondes lentes, en dégradé transparent.
  aurore(w, h, o) {
    const L = o.light;
    const bands = Array.from({ length: 4 }, (_, i) => ({
      y: h * (.12 + i * .16 + rnd(-.03, .03)), amp: h * rnd(.04, .09), thick: h * rnd(.16, .3),
      k: rnd(1.2, 2.6) / Math.max(w, 1) * 6.3, sp: rnd(.00012, .00028), ph: Math.random() * 6.3, kind: i % 2 ? 'blue' : 'acc',
    }));
    return { draw(ctx, t) {
      const pal = o.pal, step = Math.max(12, w / 90);
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (const b of bands) {
        const top = x => b.y + b.amp * Math.sin(x * b.k + t * b.sp + b.ph) + b.amp * .5 * Math.sin(x * b.k * 2.3 - t * b.sp * 1.4 + b.ph * 2);
        const g = ctx.createLinearGradient(0, b.y - b.amp * 1.5, 0, b.y + b.thick + b.amp * 1.5), c = pal[b.kind], a = (L ? .07 : .12) * (.75 + .25 * Math.sin(t * .0003 + b.ph));
        g.addColorStop(0, `rgba(${c},0)`); g.addColorStop(.35, `rgba(${c},${a})`); g.addColorStop(.6, `rgba(${c},${a * .55})`); g.addColorStop(1, `rgba(${c},0)`);
        ctx.fillStyle = g; ctx.beginPath();
        for (let x = -step; x <= w + step; x += step) ctx.lineTo(x, top(x) - b.amp * .6);
        for (let x = w + step; x >= -step; x -= step) ctx.lineTo(x, top(x) + b.thick);
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    } };
  },

  // Petites lumières qui montent en ondulant et clignotent doucement.
  lucioles(w, h, o) {
    const L = o.light;
    const make = (y = Math.random() * h) => ({ x: Math.random() * w, y, vy: -rnd(.006, .02), ph: Math.random() * 6.3, wob: rnd(.0004, .0011), amp: rnd(.1, .35),
      r: rnd(.9, 2), bs: rnd(.6, 1.6), kind: Math.random() < .7 ? 'acc' : 'white' });
    const flies = Array.from({ length: Math.min(L ? 38 : 75, Math.max(10, Math.round(w * h / (L ? 28000 : 15000)))) }, () => make());
    return { draw(ctx, t, dt) {
      const pal = o.pal;
      for (const f of flies) {
        f.y += f.vy * dt; f.x += Math.sin(t * f.wob + f.ph) * f.amp * dt * .05;
        if (f.y < -12) Object.assign(f, make(h + 12));
        const a = (.15 + .85 * Math.max(0, Math.sin(t * .001 * f.bs + f.ph))) * (L ? .5 : .9), c = pal[f.kind];
        if (o.glow()) { ctx.fillStyle = `rgba(${c},${a * .14})`; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * 6, 0, 6.3); ctx.fill(); }
        ctx.fillStyle = `rgba(${c},${a})`; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.3); ctx.fill();
      }
    } };
  },

  // Colonnes de caractères qui tombent ; la tête est claire, la traîne s'efface. Une colonne sur deux en version légère.
  pluie(w, h, o) {
    const L = o.light, fs = L ? 13 : 15, colW = Math.round(fs * 1.35), CH = '0123456789abcdef$#{}[]<>/|=+-*:;~';
    const pick = () => CH[Math.random() * CH.length | 0];
    const col = x => ({ x, y: -Math.random() * h, sp: rnd(L ? .03 : .05, L ? .07 : .12), len: Math.round(rnd(8, 22)), chars: Array.from({ length: 24 }, pick) });
    const cols = [], font = `${fs}px ${getComputedStyle(document.body).getPropertyValue('--mono') || 'monospace'}`;
    for (let x = colW / 2; x < w; x += colW) if (!L || Math.random() < .45) cols.push(col(x));
    return { draw(ctx, t, dt) {
      const pal = o.pal, A = L ? .32 : .6;
      ctx.font = font; ctx.textAlign = 'center';
      for (const c of cols) {
        c.y += c.sp * dt;
        if (c.y - c.len * fs > h) Object.assign(c, col(c.x), { y: -rnd(0, h * .4) });
        if (dt && Math.random() < dt / 300) c.chars[Math.random() * c.chars.length | 0] = pick();
        for (let j = 0; j < c.len; j++) {
          const y = c.y - j * fs;
          if (y < -fs || y > h + fs) continue;
          ctx.fillStyle = j ? `rgba(${pal.acc},${(1 - j / c.len) * A})` : `rgba(${pal.white},${Math.min(1, A * 1.5)})`;
          ctx.fillText(c.chars[(j + Math.floor(c.y / fs)) % c.chars.length], c.x, y);
        }
      }
    } };
  },
  // Reflets doux qui respirent lentement.
  halo(w, h, o) {
    const L = o.light;
    const orbs = [
      { x: .24, y: .22, r: .42, sp: .00025, ph: 0, kind: 'acc' },
      { x: .80, y: .18, r: .36, sp: .0002, ph: 2.1, kind: 'blue' },
      { x: .55, y: .82, r: .38, sp: .00018, ph: 4.2, kind: 'acc' },
    ];
    return { draw(ctx, t) {
      const pal = o.pal, base = Math.max(w, h);
      for (const b of orbs) {
        const cx = w * b.x + Math.sin(t * b.sp + b.ph) * w * .04;
        const cy = h * b.y + Math.cos(t * b.sp * 1.2 + b.ph) * h * .04;
        const rad = base * b.r * (.92 + .12 * Math.sin(t * b.sp * 1.5 + b.ph));
        const a = (L ? .10 : .18) * (.75 + .25 * Math.sin(t * b.sp + b.ph));
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
        g.addColorStop(0, `rgba(${pal[b.kind]},${a})`);
        g.addColorStop(1, `rgba(${pal[b.kind]},0)`);
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }
    } };
  },

  // Bandes de lumière obliques qui glissent en continu.
  vagues(w, h, o) {
    const L = o.light;
    return { draw(ctx, t) {
      const pal = o.pal, span = 180, off = (t * .025) % span;
      ctx.save();
      ctx.translate(w / 2, h / 2); ctx.rotate(-0.35); ctx.translate(-w / 2, -h / 2);
      const diag = Math.hypot(w, h);
      for (let x = -diag; x < diag * 1.5; x += span) {
        const px = x - off;
        const g = ctx.createLinearGradient(px, 0, px + span * .7, 0);
        g.addColorStop(0, `rgba(${pal.acc},0)`);
        g.addColorStop(.5, `rgba(${pal.acc},${L ? .08 : .14})`);
        g.addColorStop(1, `rgba(${pal.acc},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(px, -diag, span * .7, diag * 3);
      }
      ctx.restore();
    } };
  },

  // Grille fine qui défile doucement.
  grille(w, h, o) {
    const L = o.light, step = 44;
    return { draw(ctx, t) {
      const pal = o.pal, off = (t * .012) % step;
      ctx.strokeStyle = `rgba(${pal.acc},${L ? .10 : .16})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = off; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
      for (let y = off; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
      ctx.stroke();
    } };
  },

  // Faisceaux lumineux doux qui balaient lentement en diagonale.
  prisme(w, h, o) {
    const L = o.light;
    const beams = Array.from({ length: 5 }, (_, i) => ({
      x: (i + .5) * (w / 5), bw: rnd(100, 220), sp: rnd(.008, .018) * (i % 2 ? 1 : -1),
      ph: Math.random() * 6.3, kind: i % 2 ? 'acc' : 'blue',
    }));
    return { draw(ctx, t, dt) {
      const pal = o.pal;
      ctx.save();
      ctx.translate(w / 2, h / 2); ctx.rotate(-0.32); ctx.translate(-w / 2, -h / 2);
      for (const b of beams) {
        b.x += b.sp * dt;
        if (b.x < -b.bw) b.x = w + b.bw;
        if (b.x > w + b.bw) b.x = -b.bw;
        const a = (L ? .08 : .14) * (.55 + .45 * Math.sin(t * .0006 + b.ph));
        const g = ctx.createLinearGradient(b.x - b.bw / 2, 0, b.x + b.bw / 2, 0);
        g.addColorStop(0, `rgba(${pal[b.kind]},0)`);
        g.addColorStop(.5, `rgba(${pal[b.kind]},${a})`);
        g.addColorStop(1, `rgba(${pal[b.kind]},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(b.x - b.bw / 2, -h * .5, b.bw, h * 2);
      }
      ctx.restore();
    } };
  },

  // Flocons légers qui tombent et dérivent doucement.
  neige(w, h, o) {
    const L = o.light;
    const make = (y = Math.random() * h) => ({
      x: Math.random() * w, y, r: rnd(.8, 2.3), vy: rnd(.015, .042),
      ph: Math.random() * 6.3, drift: rnd(.0004, .001), amp: rnd(.12, .35),
      a: rnd(.25, L ? .45 : .75),
    });
    const flakes = Array.from({ length: Math.min(L ? 55 : 110, Math.max(18, Math.round(w * h / (L ? 26000 : 14000)))) }, () => make());
    return { draw(ctx, t, dt) {
      const pal = o.pal;
      for (const f of flakes) {
        f.y += f.vy * dt;
        f.x += Math.sin(t * f.drift + f.ph) * f.amp * dt * .04;
        if (f.y > h + 6) Object.assign(f, make(-6));
        if (f.x < -6) f.x = w + 6; else if (f.x > w + 6) f.x = -6;
        ctx.fillStyle = `rgba(${pal.white},${f.a})`;
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.3); ctx.fill();
      }
    } };
  },
};

/* Moteur : dessine la scène choisie dans un canvas, à la taille de box.
   allowed() : la scène doit-elle bouger maintenant ? Sinon une image fixe reste affichée.
   fps : limite d'images par seconde (cadencé par setTimeout + rAF pour laisser le GPU au repos entre deux images). */
function makeFx(canvas, { light, box = canvas, allowed, glow = () => true, fps = 20, sceneOf = () => fxChoice }) {
  const ctx = canvas.getContext('2d'), o = { light, glow, pal: fxPalette() };
  let w = 0, h = 0, scene = null, raf = 0, timer = 0, last = 0, running = false;
  function build() { const id = sceneOf(); scene = id === 'aucune' || !FX[id] ? null : FX[id](w, h, o); }
  function paint(t, dt) { ctx.clearRect(0, 0, w, h); scene?.draw(ctx, t, dt); }
  function resize() {
    o.pal = fxPalette();
    // Résolution 1x pour les fonds décoratifs : divise par 4 la charge GPU sur écrans HiDPI.
    const dpr = 1;
    w = box.clientWidth; h = box.clientHeight;
    if (!w || !h) return;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    build(); paint(performance.now(), 0);
  }
  function schedule() {
    if (!running) return;
    const delay = fps ? Math.max(16, Math.round(1000 / fps)) : 50;
    timer = setTimeout(() => { timer = 0; if (running) raf = requestAnimationFrame(frame); }, delay);
  }
  function frame(t) {
    raf = 0;
    if (!running) return;
    paint(t, Math.min(80, Math.max(0, t - last))); last = t;
    schedule();
  }
  const stop = () => { running = false; clearTimeout(timer); timer = 0; cancelAnimationFrame(raf); raf = 0; };
  function sync() {
    canvas.hidden = sceneOf() === 'aucune' || antiCoil();
    const on = !!scene && allowed() && !reducedMotion() && !document.hidden;
    if (on && !running) { running = true; last = performance.now(); schedule(); }
    else if (!on && running) stop();
  }
  // Nouvelle couleur : la scène garde ses éléments, seule la palette change.
  const retint = () => { o.pal = fxPalette(); if (!running && scene) paint(performance.now(), 0); };
  const setScene = () => { build(); if (w) paint(performance.now(), 0); sync(); };
  return { resize, sync, retint, setScene, stop };
}

/* ---------- Page de connexion et assistant : version pleine ---------- */
const sky = (() => {
  const visible = () => !$('#space').hidden;
  const fx = makeFx($('#sky'), { light: false, fps: 20, allowed: visible, glow: () => !document.documentElement.classList.contains('no-glow-login'), sceneOf: loginFxEffective });
  addEventListener('resize', () => { if (visible()) fx.resize(); });
  addEventListener('pageidlechange', fx.sync);
  // Choix « Animations » changé (Paramètres › Apparence) : on lance ou on fige.
  addEventListener('motionchange', () => { if (visible()) fx.sync(); });
  return { start: () => { fx.resize(); fx.sync(); }, stop: fx.stop, retint: fx.retint, setScene: fx.setScene };
})();
