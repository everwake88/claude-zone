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
  const drum = (x, y, r, glaze) => `<g transform="translate(${x} ${y}) rotate(${r})"><ellipse cx="0" cy="0" rx="30" ry="22" fill="${glaze || '#C47A2C'}"/><ellipse cx="-6" cy="-6" rx="17" ry="9" fill="${glaze ? '#D9583A' : '#E6A852'}" opacity=".85"/><circle cx="-14" cy="8" r="3" fill="#9C5A1E"/><circle cx="4" cy="10" r="2.5" fill="#9C5A1E"/><circle cx="10" cy="-12" r="2.5" fill="#F0C277"/><rect x="24" y="-5" width="20" height="10" rx="5" fill="#F4ECDF"/><circle cx="46" cy="-6" r="6" fill="#F4ECDF"/><circle cx="46" cy="6" r="6" fill="#F4ECDF"/></g>`;
  const strip = (x, y, r) => `<g transform="translate(${x} ${y}) rotate(${r})"><rect x="-40" y="-11" width="80" height="22" rx="11" fill="#C98232"/><rect x="-34" y="-8" width="52" height="8" rx="4" fill="#E8AE5A" opacity=".9"/><circle cx="-20" cy="6" r="2.5" fill="#9C5A1E"/><circle cx="8" cy="5" r="2.5" fill="#9C5A1E"/><circle cx="26" cy="-3" r="2.5" fill="#9C5A1E"/></g>`;
  const bun = (inner) => `<path d="M46 132 h108 q0 20 -14 20 h-80 q-14 0 -14 -20z" fill="#D7964A"/>${inner}<path d="M44 84 q0 -42 56 -42 q56 0 56 42 z" fill="#E0A458"/><path d="M60 70 q12 -20 34 -22" stroke="#EBBE7C" stroke-width="6" fill="none" stroke-linecap="round"/><g fill="#FBF1DC"><ellipse cx="80" cy="58" rx="4" ry="2.4" transform="rotate(-20 80 58)"/><ellipse cx="102" cy="52" rx="4" ry="2.4"/><ellipse cx="124" cy="60" rx="4" ry="2.4" transform="rotate(20 124 60)"/><ellipse cx="94" cy="70" rx="4" ry="2.4"/><ellipse cx="116" cy="72" rx="4" ry="2.4"/></g>`;
  const lettuce = (y) => `<path d="M40 ${y} q8 -8 16 0 t16 0 t16 0 t16 0 t16 0 t16 0 t16 0 v6 h-112z" fill="#6FA34A"/>`;
  const DISH = {
    burger: plate(bun(`<rect x="40" y="114" width="120" height="18" rx="9" fill="#5A2E19"/><path d="M40 110 h120 v6 l-10 12 l-8 -10 l-10 14 l-10 -12 l-12 10 l-10 -10 l-10 12 l-10 -12 l-12 10 l-8 -10 l-10 8z" fill="#F2B632"/><rect x="40" y="94" width="120" height="18" rx="9" fill="#6B3820"/><path d="M40 92 h120 v5 l-14 10 l-12 -8 l-14 10 l-14 -8 l-14 9 l-14 -9 l-14 8 l-10 -7z" fill="#F2B632"/>${lettuce(86)}`)),
    crispy: plate(bun(`<path d="M30 112 q4 -10 14 -8 q6 -8 16 -4 q8 -8 18 -3 q10 -7 20 -2 q10 -6 20 0 q10 -6 18 2 q10 -4 16 6 q10 0 10 10 q0 10 -10 12 q-4 8 -16 6 q-8 8 -18 2 q-10 6 -20 0 q-10 6 -20 0 q-10 6 -18 -1 q-10 4 -16 -4 q-12 -2 -14 -10 q-6 -4 0 -6z" fill="#C98232"/><path d="M44 112 q30 -6 60 -2 q30 -4 52 2" stroke="#E8AE5A" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M46 104 q54 6 108 0" stroke="#FFF8EC" stroke-width="6" fill="none" stroke-linecap="round"/>${lettuce(92)}`)),
    bucket: plate(`${drum(84, 76, -30)}${drum(78, 128, 20)}${drum(128, 104, 160)}<circle cx="150" cy="150" r="13" fill="#F4EEE2" stroke="#E2D8C6" stroke-width="3"/><circle cx="150" cy="150" r="8" fill="#E9C46A"/>`),
    wings: plate(`${drum(86, 80, -20, '#B8401F')}${drum(112, 128, 150, '#B8401F')}${drum(64, 130, 40, '#B8401F')}<path d="M130 58 l8 -6 M142 66 l9 -4" stroke="#5E8F3E" stroke-width="5" stroke-linecap="round"/>`),
    strips: plate(`${strip(90, 72, -14)}${strip(96, 98, -6)}${strip(92, 124, 6)}${strip(98, 148, 14)}<circle cx="148" cy="70" r="16" fill="#F4EEE2" stroke="#E2D8C6" stroke-width="3"/><circle cx="148" cy="70" r="10" fill="#F2EDE0"/><circle cx="145" cy="67" r="3" fill="#8DB36A"/>`),
    fries: plate('<rect x="64" y="60" width="72" height="84" rx="10" fill="#C2512F"/><g fill="#F3C24E"><rect x="72" y="40" width="10" height="44" rx="3"/><rect x="86" y="34" width="10" height="50" rx="3"/><rect x="100" y="38" width="10" height="46" rx="3"/><rect x="114" y="42" width="10" height="42" rx="3"/></g><rect x="64" y="78" width="72" height="66" rx="10" fill="#C2512F"/><path d="M84 112 h32" stroke="#F7E3C8" stroke-width="6" stroke-linecap="round"/>'),
    coleslaw: plate('<circle cx="100" cy="100" r="46" fill="#F4F1E8" stroke="#E2D8C6" stroke-width="4"/><g stroke-width="5" stroke-linecap="round" fill="none"><path d="M72 92 q14 -8 26 2" stroke="#9CC26B"/><path d="M104 82 q14 6 22 18" stroke="#E58B3A"/><path d="M78 114 q12 8 28 2" stroke="#B9D58C"/><path d="M110 108 q10 10 4 20" stroke="#9CC26B"/><path d="M90 100 q8 6 18 0" stroke="#E58B3A"/><path d="M86 74 q10 2 16 -2" stroke="#C9DFA8"/></g>'),
    drink: plate('<circle cx="100" cy="100" r="40" fill="#3A1F14"/><circle cx="100" cy="100" r="40" fill="none" stroke="#D9D2C6" stroke-width="6"/><circle cx="88" cy="90" r="6" fill="#E8D8C6" opacity=".6"/><rect x="104" y="40" width="7" height="60" rx="3" fill="#C2512F" transform="rotate(20 107 70)"/>'),
    shake: plate('<path d="M70 70 h60 l-8 84 h-44z" fill="#C98B4E"/><path d="M70 70 h60 l-2 20 h-56z" fill="#B57636" opacity=".5"/><path d="M64 72 q0 -18 18 -18 q4 -16 18 -16 q14 0 18 16 q18 0 18 18z" fill="#FFF6E8" stroke="#D9C3A0" stroke-width="3"/><path d="M78 64 q10 -8 22 -2" stroke="#E8D6B8" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="100" cy="46" r="9" fill="#9A5B2A"/><circle cx="100" cy="46" r="5" fill="#B87842"/><rect x="112" y="18" width="7" height="46" rx="3" fill="#C2512F" transform="rotate(16 115 40)"/><path d="M84 96 v44" stroke="#E3B47C" stroke-width="5" stroke-linecap="round" opacity=".7"/>'),
    sundae: plate('<path d="M60 104 h80 q-4 34 -40 34 q-36 0 -40 -34z" fill="#EFE7DA" stroke="#D9CDB9" stroke-width="3"/><rect x="94" y="136" width="12" height="16" fill="#E2D6C3"/><rect x="78" y="150" width="44" height="8" rx="4" fill="#E2D6C3"/><circle cx="84" cy="96" r="20" fill="#FFF8EE"/><circle cx="116" cy="96" r="20" fill="#6B3A20"/><circle cx="100" cy="78" r="20" fill="#FFF8EE"/><path d="M72 88 q14 10 28 -4 q14 12 30 0" stroke="#4A2412" stroke-width="5" fill="none" stroke-linecap="round"/><circle cx="102" cy="56" r="8" fill="#C8322A"/><path d="M102 48 q4 -10 12 -12" stroke="#5E8F3E" stroke-width="3" fill="none"/>'),
  };
  // older scene names, kept so nothing breaks
  Object.assign(DISH, { kofta: DISH.burger, chicken: DISH.bucket, shish: DISH.strips, shawarma: DISH.crispy, salad: DISH.coleslaw, crepe: DISH.shake, coffee: DISH.sundae });
  K.dish = (n) => DISH[n] || DISH.burger;


  /* ---------- the QR menu replica (the product's layout, with drawn dishes) ---------- */
  K.MENU = [
    { sec: 'برجر وتشيكن', items: [
      { id: 'kofta', n: 'دبل سماش برجر', d: 'لحمتين سماش وجبنة تشيدر', p: 240, dish: 'burger' },
      { id: 'chicken', n: 'بوكس فرايد تشيكن', d: '6 قطع مقرمشة', p: 286, dish: 'bucket' },
      { id: 'wings', n: 'أجنحة سبايسي', d: 'بالشطة والعسل', p: 120, dish: 'wings', hot: 1 },
      { id: 'shish', n: 'تشيكن ستربس', d: '5 قطع بصوص الرانش', p: 140, dish: 'strips' },
    ] },
    { sec: 'ساندوتشات', items: [
      { id: 'shawarma', n: 'كرسبي تشيكن ساندوتش', d: 'بالكول سلو والمايونيز', p: 85, dish: 'crispy' },
      { id: 'koftasand', n: 'كلاسيك برجر', d: 'لحمة وخس وطماطم', p: 95, dish: 'burger' },
    ] },
    { sec: 'سايدز', items: [
      { id: 'fries', n: 'بطاطس', d: 'مقرمشة', p: 35, dish: 'fries' },
      { id: 'tahini', n: 'كول سلو', d: '', p: 25, dish: 'coleslaw' },
    ] },
  ];
  K.row = (it) => `<div class="card row" data-item="${it.id}"><div class="art">${K.dish(it.dish)}</div><div class="tx"><b>${it.n}${it.hot ? ' <span style="color:#C2512F;font-size:15px;font-weight:700">• حراق</span>' : ''}</b><span>${it.d}</span><em>${it.p} ج</em></div><i class="pl">+</i></div>`;
  K.qrMenu = function () {
    const feat = `<div class="sec">أشهر أكلاتنا</div><div class="feat">` +
      `<div class="fc"><div class="art">${K.dish('burger')}</div><div class="lb">دبل سماش برجر<small>240 ج</small></div><i class="pl">+</i></div>` +
      `<div class="fc"><div class="art">${K.dish('bucket')}</div><div class="lb">بوكس فرايد تشيكن<small>286 ج</small></div><i class="pl">+</i></div></div>`;
    const secs = K.MENU.map((g) => `<div class="sec">${g.sec}</div>` + g.items.map(K.row).join('')).join('');
    return `<div class="pan qr-pan"><div class="hd"><div class="nm">برجر هاوس</div><div class="sb">الزمالك</div><span class="tb">ترابيزة 7</span></div>` +
      `<div class="card info"><span class="ic">${K.icon('dine')}</span><div><b>على الترابيزة 7</b><span>جاهز في حوالي 15 دقيقة · كاش أو كارت</span></div></div>` +
      `<div class="tabs"><i class="on">برجر وتشيكن</i><i>ساندوتشات</i><i>سايدز</i><i>مشروبات</i></div>${feat}${secs}<div style="height:160px"></div></div>`;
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
    store: ic('<path d="M6 18l4-10h28l4 10"/><path d="M6 18a6 6 0 0 0 12 0 6 6 0 0 0 12 0 6 6 0 0 0 12 0"/><path d="M9 24v18h30V24M20 42V31h8v11"/>'),
    sparkle: ic('<path d="M20 6l3.5 10.5L34 20l-10.5 3.5L20 34l-3.5-10.5L6 20l10.5-3.5z"/><path d="M37 30l1.6 4.4L43 36l-4.4 1.6L37 42l-1.6-4.4L31 36l4.4-1.6z"/>'),
    users: ic('<circle cx="18" cy="17" r="7"/><path d="M5 41c1.6-8 6.4-12 13-12s11.4 4 13 12"/><circle cx="33" cy="15" r="6"/><path d="M34 27c5 .4 8.4 3.8 9.6 10"/>'),
    piggy: ic('<path d="M10 22a14 11 0 0 1 26-3h5v9l-4 2-2 6h-5l-1-3H19l-1 3h-5l-2-6c-2-2-2-5-1-8z"/><path d="M21 13h8"/><circle cx="32" cy="22" r="1"/>'),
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
