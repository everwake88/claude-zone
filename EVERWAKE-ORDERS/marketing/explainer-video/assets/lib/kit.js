/* Everwake explainer — shared kit: the stick-figure rig, its poses and walk cycle, the
   seam helpers and the drawn dishes. Everything is built once at load and animated only by
   the scene's paused GSAP timeline, so every frame is a function of time. */
(function () {
  const K = {};
  // a deterministic PRNG for anything scattered
  K.rng = function (seed) {
    let a = seed >>> 0;
    return function () { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  };

  /* ---------- figures ---------- */
  // hip at (0,0); thigh 62 + shin 60; torso 104 up; arms hang from y = -94
  const bone = (h, cls) => `<b class="bn${cls ? ' ' + cls : ''}" style="height:${h}px"></b>`;
  const leg = (s) => `<div class="j leg leg${s}">${bone(62)}<div class="j knee" style="top:62px">${bone(60)}<i class="foot"></i></div></div>`;
  const arm = (s, prop) => `<div class="j arm arm${s}" style="top:-94px">${bone(52)}<div class="j elbow" style="top:52px">${bone(48)}<div class="j hand" style="top:46px"><div class="hold">${prop || ''}</div></div></div></div>`;
  const PROPS = {
    phone: '<div class="mini-phone"><i></i></div>',
    paper: '<div class="paper"></div>',
    tray: '<div style="position:absolute;left:-10px;top:-8px;width:90px;height:10px;border-radius:5px;background:currentColor"></div>',
    bag: '<div style="position:absolute;left:-22px;top:0;width:44px;height:50px;border-radius:6px;border:4px solid currentColor;box-sizing:border-box"></div>',
  };
  const ACC = {
    cap: '<i class="acc cap"></i><i class="acc brim"></i>',
    hair: '<i class="acc hair"></i>',
    hijab: '<i class="acc hijab"></i><i class="acc drape"></i>',
    pony: '<i class="acc hair"></i><i class="acc pony"></i>',
    chef: '<i class="acc chef"></i>',
    helmet: '<i class="acc helmet"></i><i class="acc visor"></i>',
    beard: '<i class="acc hair"></i><i class="acc beard"></i>',
    curly: '<i class="acc hair" style="height:22px;border-radius:14px 14px 4px 4px"></i>',
    none: '',
  };
  K.figHTML = function (o) {
    const acc = ACC[o.acc || 'none'] || '';
    const head = o.acc === 'hijab'
      ? `<div class="headg">${acc}<i class="head"></i><i class="eye"></i><i class="mouth"></i></div>`
      : `<div class="headg"><i class="head"></i>${acc}<i class="eye"></i><i class="mouth"></i></div>`;
    return `<div class="fx">${leg('B')}<div class="j torso">${arm('B', PROPS[o.propB])}${bone(104, 'up')}<div class="j neck" style="top:-104px">${head}</div>${arm('F', PROPS[o.propF])}</div>${leg('F')}</div>`;
  };
  // fill every .fig[data-fig] inside a scene: data-fig="acc:cap; propF:phone"
  K.mount = function (root) {
    root.querySelectorAll('.fig[data-fig]').forEach((el) => {
      const o = {};
      (el.getAttribute('data-fig') || '').split(';').forEach((kv) => {
        const [k, v] = kv.split(':').map((s) => (s || '').trim());
        if (k) o[k] = v;
      });
      if (o.acc === 'hijab') el.classList.add('hijab');
      el.innerHTML = K.figHTML(o);
      el.querySelectorAll('.up').forEach((b) => { b.style.top = '-104px'; });
      el.querySelectorAll('.mouth').forEach((m) => { m.style.opacity = o.smile === '1' ? '1' : '0'; });
    });
    root.querySelectorAll('[data-dish]').forEach((el) => { el.innerHTML = K.dish(el.getAttribute('data-dish')); });
    root.querySelectorAll('[data-icon]').forEach((el) => { el.innerHTML = K.icon(el.getAttribute('data-icon')); });
    root.querySelectorAll('[data-qr="menu"]').forEach((el) => { el.innerHTML = K.qrMenu(); });
    root.querySelectorAll('[data-mark]').forEach((el) => { el.innerHTML = K.MARK; });
    root.querySelectorAll('[data-qrcode]').forEach((el) => { el.innerHTML = K.QR; });
    // the renderer collapses a plain space that follows a coloured word span, so the
    // space between two word spans becomes a no-break space in the text face plus a
    // zero-width break opportunity (lines can still wrap there)
    root.querySelectorAll('.wd').forEach((el) => {
      const n = el.nextSibling, m = n && n.nextSibling;
      if (n && n.nodeType === 3 && /^\s+$/.test(n.textContent) && m && m.nodeType === 1 && m.classList.contains('wd')) {
        const g = document.createElement('span');
        g.className = 'gp'; g.textContent = '\u00a0';
        n.replaceWith(g, document.createTextNode('\u200b'));
      }
    });
  };

  const J = {
    lB: '.legB', kB: '.legB .knee', lF: '.legF', kF: '.legF .knee',
    t: '.torso', n: '.neck', aB: '.armB', eB: '.armB .elbow', aF: '.armF', eF: '.armF .elbow',
    pB: '.armB .hold', pF: '.armF .hold',
  };
  const part = (fig, k) => fig.querySelector(J[k]);
  K.part = part;

  // rotations in degrees, local frame facing +x: limbs hang at 0, negative swings forward;
  // torso and neck stand at 0, positive leans forward; knees bend positive
  K.POSE = {
    stand: { lB: 3, kB: 0, lF: -3, kF: 0, t: 0, n: 0, aB: 9, eB: -6, aF: -9, eF: -6, pF: 0, pB: 0 },
    think: { aF: -72, eF: -150, n: -10, t: -2, aB: 10, eB: -4 },
    phone: { aF: -36, eF: -96, pF: 132, aB: -22, eB: -88, n: 16, t: 4 },
    phoneUp: { aF: -58, eF: -72, pF: 130, n: 4, t: 0, aB: 8, eB: -6 },
    sit: { lB: -86, kB: 88, lF: -92, kF: 92, t: 4 },
    sitPhone: { lB: -86, kB: 88, lF: -92, kF: 92, t: 8, aF: -40, eF: -92, pF: 132, aB: -26, eB: -84, n: 18 },
    sitTalk: { lB: -86, kB: 88, lF: -92, kF: 92, t: -2, aF: -48, eF: -58, aB: 6, eB: -40, n: -4 },
    sitEat: { lB: -86, kB: 88, lF: -92, kF: 92, t: 12, aF: -70, eF: -40, aB: -60, eB: -46, n: 14 },
    wave: { aF: -158, eF: -28, aB: 8, eB: -6, n: -4 },
    point: { aF: -84, eF: -8, n: 0 },
    talk: { aF: -46, eF: -52, aB: 10, eB: -10, n: -4 },
    shrug: { aF: -30, eF: -110, aB: 30, eB: -110, n: 8 },
    cheer: { aF: -150, eF: -20, aB: -150, eB: -20, n: -10 },
    hold: { aF: -40, eF: -60, aB: 8, eB: -6 },
    tapPhone: { aF: -70, eF: -40, pF: 108, n: 14, t: 6 },
  };
  K.pose = function (tl, fig, pose, t, d, ease) {
    const p = typeof pose === 'string' ? K.POSE[pose] : pose;
    for (const k in p) {
      const el = part(fig, k);
      if (!el) continue;
      if (d) tl.to(el, { rotation: p[k], duration: d, ease: ease || 'power2.inOut' }, t);
      else if (!t) gsap.set(el, { rotation: p[k] });   // a set at 0 never renders at frame 0
      else tl.set(el, { rotation: p[k] }, t);
    }
  };
  // place at t = 0: x, y are offsets from the element's CSS left/top (hip on the floor = y 0)
  K.place = function (tl, fig, o) {
    const s = o.s || 1, f = o.f || 1;
    gsap.set(fig, { x: o.x || 0, y: o.y || 0, scaleX: f * s, scaleY: s, opacity: o.o == null ? 1 : o.o });
    K.pose(tl, fig, 'stand', 0, 0);
    if (o.pose) K.pose(tl, fig, o.pose, 0, 0);
  };
  // walk from x0 to x1 (facing comes from the sign of the move); legs stay on the floor
  K.walk = function (tl, fig, t0, dur, x0, x1, o) {
    o = o || {};
    const A = o.A || 24, y = o.y || 0, step = o.step || 0.42;
    const n = Math.max(2, Math.round(dur / step)), s = dur / n;
    tl.fromTo(fig, { x: x0 }, { x: x1, duration: dur, ease: o.ease || 'none', immediateRender: false }, t0);
    for (let i = 0; i < n; i++) {
      const t = t0 + i * s, sg = i % 2 ? 1 : -1, e = 'sine.inOut';
      tl.to(part(fig, 'lF'), { rotation: -sg * A, duration: s, ease: e }, t);
      tl.to(part(fig, 'lB'), { rotation: sg * A, duration: s, ease: e }, t);
      const k = sg < 0 ? 'kF' : 'kB', k2 = sg < 0 ? 'kB' : 'kF';
      tl.to(part(fig, k), { rotation: 40, duration: s / 2, ease: 'sine.out' }, t);
      tl.to(part(fig, k), { rotation: 4, duration: s / 2, ease: 'sine.in' }, t + s / 2);
      tl.to(part(fig, k2), { rotation: 2, duration: s, ease: e }, t);
      if (!o.keepArms) {
        tl.to(part(fig, 'aF'), { rotation: sg * A * 0.75, duration: s, ease: e }, t);
        tl.to(part(fig, 'aB'), { rotation: -sg * A * 0.75, duration: s, ease: e }, t);
        tl.to(part(fig, 'eF'), { rotation: -14, duration: s, ease: e }, t);
        tl.to(part(fig, 'eB'), { rotation: -14, duration: s, ease: e }, t);
      }
      tl.to(fig, { y: y, duration: s / 2, ease: 'sine.out' }, t);
      tl.to(fig, { y: y + 10, duration: s / 2, ease: 'sine.in' }, t + s / 2);
    }
    // plant: feet together, hip back up
    tl.to(part(fig, 'lF'), { rotation: -3, duration: 0.22, ease: 'power2.out' }, t0 + dur);
    tl.to(part(fig, 'lB'), { rotation: 3, duration: 0.22, ease: 'power2.out' }, t0 + dur);
    tl.to(part(fig, 'kF'), { rotation: 0, duration: 0.22 }, t0 + dur);
    tl.to(part(fig, 'kB'), { rotation: 0, duration: 0.22 }, t0 + dur);
    tl.to(fig, { y: y, duration: 0.22, ease: 'power2.out' }, t0 + dur);
    if (!o.keepArms) K.pose(tl, fig, { aF: -9, aB: 9, eF: -6, eB: -6 }, t0 + dur, 0.3);
  };
  // anticipation dip before a move (squash), then a small overshoot on landing
  K.dip = function (tl, fig, t, y) {
    tl.to(fig, { y: (y || 0) + 8, duration: 0.12, ease: 'power2.out' }, t);
    tl.to(fig, { y: y || 0, duration: 0.16, ease: 'power2.in' }, t + 0.12);
  };
  // sit down onto a seat whose top is h px above the floor (hip drops by 126 - h)
  K.sit = function (tl, fig, t, h, pose) {
    const drop = 126 - (h || 64);
    tl.to(fig, { y: 12, duration: 0.14, ease: 'power2.out' }, t);
    K.pose(tl, fig, pose || 'sit', t + 0.1, 0.42, 'power3.out');
    tl.to(fig, { y: drop + 6, duration: 0.34, ease: 'power3.in' }, t + 0.14);
    tl.to(fig, { y: drop, duration: 0.18, ease: 'back.out(2)' }, t + 0.48);
  };
  K.stand = function (tl, fig, t) {
    tl.to(fig, { y: 70, duration: 0.14, ease: 'power2.out' }, t);
    K.pose(tl, fig, 'stand', t + 0.1, 0.36, 'power2.out');
    tl.to(fig, { y: -6, duration: 0.28, ease: 'power3.out' }, t + 0.14);
    tl.to(fig, { y: 0, duration: 0.16, ease: 'power2.in' }, t + 0.42);
  };
  // talking: the front hand beats on stressed words; head nods once per beat
  K.talk = function (tl, fig, t, dur, base) {
    const b = base || {}, n = Math.max(1, Math.floor(dur / 0.55));
    for (let i = 0; i < n; i++) {
      const tt = t + i * 0.55;
      tl.to(part(fig, 'eF'), { rotation: (b.eF || -52) - (i % 2 ? 26 : 0), duration: 0.27, ease: 'sine.inOut' }, tt);
      tl.to(part(fig, 'n'), { rotation: (b.n || 0) + (i % 2 ? -4 : 3), duration: 0.27, ease: 'sine.inOut' }, tt);
    }
  };
  K.blink = function (tl, fig, t) {
    const e = fig.querySelector('.eye');
    tl.to(e, { scaleY: 0.1, duration: 0.06 }, t);
    tl.to(e, { scaleY: 1, duration: 0.08 }, t + 0.1);
  };
  K.smile = function (tl, fig, t, on) {
    tl.to(fig.querySelector('.mouth'), { opacity: on === false ? 0 : 1, duration: 0.15 }, t);
  };
  K.turn = function (tl, fig, t, f, s) {
    tl.to(fig, { scaleX: f * (s || 1), duration: 0.2, ease: 'power2.inOut' }, t);
  };

  /* ---------- seams: cut-the-curve, the film's current carries content rightward ---------- */
  // entry: x −230 → 0, power4.out 0.45 s, ignites at opacity 0.35
  K.enter = function (tl, el, t, o) {
    o = o || {};
    tl.fromTo(el, { x: -(o.d || 230), opacity: 0.35 }, { x: 0, opacity: 1, duration: o.dur || 0.45, ease: 'power4.out', immediateRender: !t }, t || 0);
  };
  // exit: x 0 → +230, power4.in 0.32 s; the fade finishes at ~75% of the travel
  K.exit = function (tl, el, end, o) {
    o = o || {};
    const dur = o.dur || 0.32, t = end - dur - 0.02;
    tl.to(el, { x: o.d || 230, duration: dur, ease: 'power4.in' }, t);
    tl.to(el, { opacity: 0, duration: dur * 0.75, ease: 'none' }, t + dur * 0.25);
  };
  // zoom-through (push): exit grows 1 → 1.2 with blur, entry grows 0.75 → 1
  K.zoomIn = function (tl, el, t, o) {
    o = o || {};
    tl.fromTo(el, { scale: 0.75, opacity: 0.15, filter: `blur(${o.blur || 18}px)` }, { scale: 1, opacity: 1, filter: 'blur(0px)', duration: 0.5, ease: 'expo.out', immediateRender: !t }, t || 0);
  };
  K.zoomOut = function (tl, el, end, o) {
    o = o || {};
    const t = end - 0.22;
    tl.to(el, { scale: 1.2, filter: `blur(${o.blur || 18}px)`, duration: 0.2, ease: 'power3.in' }, t);
    tl.to(el, { opacity: 0.15, duration: 0.2, ease: 'none' }, t);
  };
  // inverse zoom (pull): arrives oversized and retracts
  K.pullIn = function (tl, el, t, o) {
    o = o || {};
    tl.fromTo(el, { scale: 1.25, opacity: 0.15, filter: `blur(${o.blur || 18}px)` }, { scale: 1, opacity: 1, filter: 'blur(0px)', duration: 0.6, ease: 'expo.out', immediateRender: !t }, t || 0);
  };
  K.pullOut = function (tl, el, end, o) {
    o = o || {};
    const t = end - 0.22;
    tl.to(el, { scale: 0.8, filter: `blur(${o.blur || 18}px)`, duration: 0.2, ease: 'power3.in' }, t);
    tl.to(el, { opacity: 0.15, duration: 0.2, ease: 'none' }, t);
  };
  // arrival cascade (waterfall entry): binary opacity, from below, overlapping
  K.cascade = function (tl, els, t, o) {
    o = o || {};
    let tt = t, gap = o.gap || 0.07;
    Array.from(els).forEach((el, i) => {
      tl.set(el, { opacity: 1 }, tt);
      tl.fromTo(el, { y: o.y || 50 }, { y: 0, duration: o.dur || 0.18, ease: 'power4.out', immediateRender: false }, tt);
      tt += gap; gap *= 0.84;
    });
  };
  // nudge curve: slow-fast-slow group slide (10/65/25 of the distance)
  K.nudge = function (tl, el, t, prop, from, to, dur) {
    const d = to - from, D = dur || 1.1;
    tl.fromTo(el, { [prop]: from }, { [prop]: from + d * 0.1, duration: D * 0.2, ease: 'power3.in', immediateRender: false }, t);
    tl.to(el, { [prop]: from + d * 0.75, duration: D * 0.18, ease: 'none' }, t + D * 0.2);
    tl.to(el, { [prop]: to, duration: D * 0.62, ease: 'power4.out' }, t + D * 0.38);
  };
  // a value counting up, written into the element's text
  K.count = function (tl, el, t, from, to, dur, fmt) {
    const o = { v: from };
    const f = fmt || ((v) => String(Math.round(v)));
    tl.fromTo(o, { v: from }, { v: to, duration: dur, ease: 'power2.out', immediateRender: false, onUpdate: () => { el.textContent = f(o.v); } }, t);
  };
  // ring: a shake with decaying amplitude (finite, deterministic)
  K.shake = function (tl, el, t, dur, amp) {
    const n = Math.floor(dur / 0.07), a = amp || 9;
    for (let i = 0; i < n; i++) {
      tl.to(el, { rotation: (i % 2 ? -1 : 1) * a * (1 - i / n), duration: 0.07, ease: 'sine.inOut' }, t + i * 0.07);
    }
    tl.to(el, { rotation: 0, duration: 0.1 }, t + n * 0.07);
  };

  /* ---------- drawn dishes (top view, flat) ---------- */
  const plate = (inner, bg) => `<svg viewBox="0 0 200 200" preserveAspectRatio="xMidYMid slice"><rect width="200" height="200" fill="${bg || '#E9DCC8'}"/>` +
    `<circle cx="100" cy="104" r="80" fill="#000" opacity=".08"/><circle cx="100" cy="100" r="80" fill="#FBF8F3"/><circle cx="100" cy="100" r="62" fill="none" stroke="#EDE6DA" stroke-width="3"/>${inner}</svg>`;
  const DISH = {
    kofta: plate('<g transform="rotate(-18 100 100)"><rect x="40" y="70" width="120" height="22" rx="11" fill="#8A4A2B"/><rect x="40" y="104" width="120" height="22" rx="11" fill="#7A3F24"/><rect x="28" y="79" width="144" height="4" rx="2" fill="#B9A58A"/><rect x="28" y="113" width="144" height="4" rx="2" fill="#B9A58A"/><circle cx="62" cy="80" r="3" fill="#5A2E19"/><circle cx="110" cy="84" r="3" fill="#5A2E19"/><circle cx="84" cy="114" r="3" fill="#4C2615"/><circle cx="136" cy="112" r="3" fill="#4C2615"/></g><circle cx="58" cy="146" r="10" fill="#5E8F3E"/><circle cx="72" cy="152" r="8" fill="#78A84E"/><path d="M128 140 q14 -10 26 4" stroke="#D84B32" stroke-width="7" fill="none" stroke-linecap="round"/>'),
    chicken: plate('<path d="M58 118 q-6 -46 40 -58 q44 -8 52 34 q6 30 -30 44 q-40 12 -62 -20z" fill="#C9772F"/><path d="M70 110 q0 -30 30 -38" stroke="#E3A15A" stroke-width="8" fill="none" stroke-linecap="round"/><path d="M118 132 q18 -8 22 -26" stroke="#9E5520" stroke-width="6" fill="none" stroke-linecap="round"/><circle cx="148" cy="148" r="11" fill="#F0E2B6"/><circle cx="150" cy="146" r="5" fill="#F7EFD4"/><path d="M48 70 l14 8" stroke="#5E8F3E" stroke-width="7" stroke-linecap="round"/>'),
    shish: plate('<g transform="rotate(14 100 100)"><rect x="26" y="96" width="148" height="5" rx="2" fill="#B9A58A"/><rect x="42" y="84" width="22" height="28" rx="7" fill="#E1A04A"/><rect x="70" y="86" width="14" height="24" rx="5" fill="#5E8F3E"/><rect x="90" y="84" width="22" height="28" rx="7" fill="#D98E3A"/><rect x="118" y="86" width="14" height="24" rx="5" fill="#D84B32"/><rect x="138" y="84" width="22" height="28" rx="7" fill="#E1A04A"/></g><circle cx="70" cy="146" r="16" fill="#F2EEE6" stroke="#E2D9C9" stroke-width="3"/><circle cx="132" cy="58" r="9" fill="#F3D36B"/>'),
    shawarma: plate('<g transform="rotate(-24 100 100)"><rect x="44" y="76" width="112" height="48" rx="24" fill="#E8C98E"/><rect x="44" y="76" width="34" height="48" rx="17" fill="#F2DDB2"/><path d="M56 88 h86 M56 112 h86" stroke="#D3AE6C" stroke-width="3"/><rect x="134" y="82" width="22" height="36" rx="10" fill="#B9672E"/><rect x="140" y="86" width="10" height="10" rx="4" fill="#5E8F3E"/></g><path d="M44 150 h40" stroke="#D84B32" stroke-width="7" stroke-linecap="round"/>'),
    fries: plate('<rect x="64" y="60" width="72" height="84" rx="10" fill="#C2512F"/><g fill="#F3C24E"><rect x="72" y="40" width="10" height="44" rx="3"/><rect x="86" y="34" width="10" height="50" rx="3"/><rect x="100" y="38" width="10" height="46" rx="3"/><rect x="114" y="42" width="10" height="42" rx="3"/></g><rect x="64" y="78" width="72" height="66" rx="10" fill="#C2512F"/>'),
    salad: plate('<circle cx="100" cy="100" r="44" fill="#EFE6CF"/><circle cx="100" cy="100" r="30" fill="#E3D2A6"/><path d="M84 98 q16 -12 32 0" stroke="#C49B4E" stroke-width="5" fill="none"/><circle cx="96" cy="88" r="4" fill="#5E8F3E"/><circle cx="110" cy="106" r="4" fill="#5E8F3E"/>'),
    crepe: plate('<g transform="rotate(-12 100 100)"><path d="M34 118 L92 58 L110 130 Z" fill="#D9A65B"/><path d="M80 128 L136 56 L166 122 Z" fill="#E2B46A"/><path d="M80 128 L136 56" stroke="#B57E34" stroke-width="4"/><path d="M48 112 l12 -10 l10 12 l12 -14 l10 12 l12 -14 l12 12 l12 -16 l12 14" stroke="#5A3420" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g><circle cx="140" cy="150" r="9" fill="#D84B32"/><circle cx="154" cy="140" r="8" fill="#C93F2A"/><circle cx="153" cy="156" r="7" fill="#E05A3E"/><circle cx="62" cy="150" r="3" fill="#fff" opacity=".9"/><circle cx="74" cy="156" r="2.5" fill="#fff" opacity=".9"/>'),
    drink: plate('<circle cx="100" cy="100" r="40" fill="#3A1F14"/><circle cx="100" cy="100" r="40" fill="none" stroke="#D9D2C6" stroke-width="6"/><circle cx="88" cy="90" r="6" fill="#E8D8C6" opacity=".6"/><rect x="104" y="40" width="7" height="60" rx="3" fill="#C2512F" transform="rotate(20 107 70)"/>'),
    coffee: plate('<circle cx="100" cy="100" r="34" fill="#F7F2EA" stroke="#DED4C4" stroke-width="5"/><circle cx="100" cy="100" r="24" fill="#5A3420"/><circle cx="100" cy="100" r="9" fill="#8A5A36"/><rect x="132" y="94" width="22" height="12" rx="6" fill="#F7F2EA" stroke="#DED4C4" stroke-width="4"/>'),
  };
  K.dish = (n) => DISH[n] || DISH.kofta;


  /* ---------- the QR menu replica (the product's layout, with drawn dishes) ---------- */
  K.MENU = [
    { sec: 'مشويات', items: [
      { id: 'kofta', n: 'كفتة مشوية', d: 'نص كيلو على الفحم', p: 240, dish: 'kofta' },
      { id: 'chicken', n: 'فرخة مشوية', d: 'فرخة كاملة بالتتبيلة', p: 286, dish: 'chicken' },
      { id: 'wings', n: 'أجنحة فراخ', d: 'بالشطة والليمون', p: 120, dish: 'shish', hot: 1 },
      { id: 'shish', n: 'شيش طاووق', d: 'فراخ متبلة على الفحم', p: 140, dish: 'shish' },
    ] },
    { sec: 'ساندوتشات', items: [
      { id: 'shawarma', n: 'ساندوتش شاورما فراخ', d: 'بالتومية والمخلل', p: 85, dish: 'shawarma' },
      { id: 'koftasand', n: 'ساندوتش كفتة', d: 'عيش بلدي وطحينة', p: 95, dish: 'shawarma' },
    ] },
    { sec: 'أطباق جانبية', items: [
      { id: 'fries', n: 'بطاطس محمرة', d: 'مقرمشة', p: 35, dish: 'fries' },
      { id: 'tahini', n: 'سلطة طحينة', d: '', p: 25, dish: 'salad' },
    ] },
  ];
  K.row = (it) => `<div class="card row" data-item="${it.id}"><div class="art">${K.dish(it.dish)}</div><div class="tx"><b>${it.n}${it.hot ? ' <span style="color:#C2512F;font-size:15px;font-weight:700">• حراق</span>' : ''}</b><span>${it.d}</span><em>${it.p} ج</em></div><i class="pl">+</i></div>`;
  K.qrMenu = function () {
    const feat = `<div class="sec">أشهر أكلاتنا</div><div class="feat">` +
      `<div class="fc"><div class="art">${K.dish('kofta')}</div><div class="lb">كفتة مشوية<small>240 ج</small></div><i class="pl">+</i></div>` +
      `<div class="fc"><div class="art">${K.dish('chicken')}</div><div class="lb">فرخة مشوية<small>286 ج</small></div><i class="pl">+</i></div></div>`;
    const secs = K.MENU.map((g) => `<div class="sec">${g.sec}</div>` + g.items.map(K.row).join('')).join('');
    return `<div class="pan qr-pan"><div class="hd"><div class="nm">مشويات النيل</div><div class="sb">الزمالك</div><span class="tb">ترابيزة 7</span></div>` +
      `<div class="card info"><span class="ic">${K.icon('dine')}</span><div><b>على الترابيزة 7</b><span>جاهز في حوالي 15 دقيقة · كاش أو كارت</span></div></div>` +
      `<div class="tabs"><i class="on">مشويات</i><i>ساندوتشات</i><i>أطباق جانبية</i><i>مشروبات</i></div>${feat}${secs}<div style="height:160px"></div></div>`;
  };

  /* ---------- line icons (stroke 4, round) ---------- */
  const ic = (d, vb) => `<svg viewBox="${vb || '0 0 48 48'}" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ICON = {
    qr: ic('<rect x="6" y="6" width="14" height="14" rx="2"/><rect x="28" y="6" width="14" height="14" rx="2"/><rect x="6" y="28" width="14" height="14" rx="2"/><path d="M28 28h6v6M42 28v14H34M28 40v2"/>'),
    bag: ic('<path d="M10 16h28l-2 26H12z"/><path d="M17 16v-3a7 7 0 0 1 14 0v3"/>'),
    dine: ic('<path d="M14 6v14a4 4 0 0 0 8 0V6M18 24v18M34 6c-5 4-5 14 0 18v18"/>'),
    scooter: ic('<circle cx="11" cy="36" r="6"/><circle cx="38" cy="36" r="6"/><path d="M17 36h15l4-14h-8M34 14h6"/><path d="M8 26h14v10"/>'),
    card: ic('<rect x="5" y="11" width="38" height="26" rx="4"/><path d="M5 19h38M12 30h8"/>'),
    cash: ic('<rect x="5" y="13" width="38" height="22" rx="3"/><circle cx="24" cy="24" r="5"/><path d="M11 19v10M37 19v10"/>'),
    bell: ic('<path d="M12 34V22a12 12 0 0 1 24 0v12l3 4H9z"/><path d="M20 42a4 4 0 0 0 8 0"/>'),
    check: ic('<path d="M10 25l9 9 19-20"/>'),
    mic: ic('<rect x="17" y="5" width="14" height="24" rx="7"/><path d="M10 23a14 14 0 0 0 28 0M24 37v6"/>'),
    gift: ic('<rect x="7" y="18" width="34" height="24" rx="3"/><path d="M5 12h38v6H5zM24 12v30"/><path d="M24 12c-4-8-14-8-12 0M24 12c4-8 14-8 12 0"/>'),
    star: ic('<path d="M24 5l5.6 12 13 1.4-9.7 8.8 2.7 12.8L24 33.5 12.4 40l2.7-12.8-9.7-8.8 13-1.4z"/>'),
    nfc: ic('<path d="M16 14a14 14 0 0 1 0 20M23 9a21 21 0 0 1 0 30M30 4a28 28 0 0 1 0 40"/><circle cx="9" cy="24" r="3"/>'),
    pin: ic('<path d="M24 44s14-13 14-24a14 14 0 0 0-28 0c0 11 14 24 14 24z"/><circle cx="24" cy="20" r="5"/>'),
    chat: ic('<path d="M8 10h32v22H20l-9 8v-8H8z"/>'),
    chart: ic('<path d="M6 42h36M12 34V22M22 34V12M32 34V18"/>'),
    download: ic('<path d="M24 6v24M14 20l10 10 10-10M8 40h32"/>'),
    heart: ic('<path d="M24 41S6 30 6 17a9 9 0 0 1 18-3 9 9 0 0 1 18 3c0 13-18 24-18 24z"/>'),
    link: ic('<path d="M20 28l8-8M17 22l-5 5a7 7 0 0 0 10 10l5-5M31 26l5-5a7 7 0 0 0-10-10l-5 5"/>'),
    user: ic('<circle cx="24" cy="16" r="8"/><path d="M8 42c2-10 8-14 16-14s14 4 16 14"/>'),
    calendar: ic('<rect x="6" y="9" width="36" height="33" rx="4"/><path d="M6 18h36M15 5v8M33 5v8"/>'),
    cake: ic('<path d="M8 42h32V26H8zM8 32c5 3 11 3 16 0s11-3 16 0"/><path d="M24 26v-8M24 12v-1"/>'),
    google: ic('<path d="M38 24H24v6h8a9 9 0 1 1-3-10"/>'),
    lock: ic('<rect x="9" y="21" width="30" height="21" rx="4"/><path d="M15 21v-6a9 9 0 0 1 18 0v6"/>'),
  };
  K.icon = (n) => ICON[n] || ICON.qr;


  // a fixed 7x7 QR-like pattern (decorative, not a real code)
  K.QR = (() => {
    const r = K.rng(7), cells = [];
    for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
      const corner = (x < 3 && y < 3) || (x > 3 && y < 3) || (x < 3 && y > 3);
      const ring = corner && !((x === 1 && y === 1) || (x === 5 && y === 1) || (x === 1 && y === 5));
      const on = corner ? (ring || (x % 4 === 1 && y % 4 === 1)) : r() > 0.45;
      cells.push(`<i${on ? '' : ' class="o"'}></i>`);
    }
    return `<div class="qrcode">${cells.join('')}</div>`;
  })();

  // the Everwake mark, inline (brand/logo/everwake-mark.svg)
  K.MARK = '<svg viewBox="-15.6371 -15.6371 31.2742 31.2742" width="100%" height="100%"><circle cx="0" cy="0" r="15.1816" fill="none" stroke="#B8913F" stroke-width="0.9109"/><path d="M -8.1601 4.9335 C -2.7227 -3.2890 2.7287 -3.2890 8.1601 4.9335" fill="none" stroke="#FFFFFF" stroke-width="1.6700" stroke-linecap="round"/><path d="M -5.6953 7.5936 C -1.8984 1.3944 1.8945 1.3944 5.6914 7.5936" fill="none" stroke="#B8913F" stroke-width="1.2904" stroke-linecap="round"/><circle cx="0" cy="-5.1210" r="1.6700" fill="#FFFFFF"/></svg>';


  window.Kit = K;
})();
