/* The vertical film's helpers, over kit.js. */
(function () {
  const V = {};
  const K = window.Kit;
  // headlines: data-h="line one|*gold words* here"; Latin words are isolated so they never flip
  const words = (s) => s.split('|').map((ln) => {
    let on = false;
    return '<div>' + ln.split(' ').map((w) => {
      const a = w.startsWith('*'), z = w.endsWith('*');
      if (a) on = true;
      const t = w.replace(/\*/g, '').replace(/~/g, ' '), h = `<span class="wd${on ? ' g' : ''}">${/^[A-Za-z]/.test(t) ? `<span class="en">${t}</span>` : t}</span>`;
      if (z) on = false;
      return h;
    }).join(' ') + '</div>';
  }).join('');
  const STAR = (f) => `<svg viewBox="0 0 48 48"><path d="M24 4l6 12.6 13.8 1.7-10.2 9.5 2.7 13.7L24 34.6 11.7 41.5l2.7-13.7L4.2 18.3 18 16.6z" fill="${f ? '#D4A94B' : 'none'}" stroke="${f ? '#D4A94B' : '#B9BDB8'}" stroke-width="3" stroke-linejoin="round"/></svg>`;
  V.mount = function (R) {
    R.querySelectorAll('[data-h]').forEach((e) => { e.innerHTML = words(e.getAttribute('data-h')); });
    R.querySelectorAll('[data-vq]').forEach((e) => { e.innerHTML = V.QR; e.classList.add('vq'); e.style.gridTemplateColumns = `repeat(${V.N},1fr)`; });
    R.querySelectorAll('[data-shop]').forEach((e) => { e.innerHTML = V.SHOP; });
    R.querySelectorAll('[data-stars]').forEach((e) => { const w = e.getAttribute('data-stars'); e.innerHTML = [1, 2, 3, 4, 5].map(() => `<span style="width:${w}px;height:${w}px">${STAR(0)}<em>${STAR(1)}</em></span>`).join(''); });
    R.querySelectorAll('[data-d14]').forEach((e) => { e.innerHTML = Array.from({ length: 14 }, () => '<i><u></u></i>').join(''); });
    K.mount(R);
    R.querySelectorAll('.stars em').forEach((e) => { e.style.cssText = 'position:absolute;inset:0;display:block'; });
  };
  V.N = 15;
  V.QR = (() => {
    const n = V.N, r = K.rng(41), out = [];
    const f = (x, y) => (x < 5 && y < 5 ? [x, y] : x >= n - 5 && y < 5 ? [x - n + 5, y] : x < 5 && y >= n - 5 ? [x, y - n + 5] : null);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const c = f(x, y);
      const near = (x < 6 && y < 6) || (x >= n - 6 && y < 6) || (x < 6 && y >= n - 6);
      const on = c ? (c[0] === 0 || c[0] === 4 || c[1] === 0 || c[1] === 4 || (c[0] === 2 && c[1] === 2)) : !near && r() > 0.46;
      out.push(`<i${on ? '' : ' class="o"'}></i>`);
    }
    return out.join('');
  })();
  // the shop front, 300 x 250 units, standing on the floor
  V.SHOP = (() => {
    const s = [];
    for (let i = 0; i < 8; i++) s.push(`<path d="M${i * 37.5} 74h37.5v26a18.75 16 0 0 1-37.5 0z" fill="${i % 2 ? '#F3F5F6' : '#B8913F'}"/>`);
    return `<svg viewBox="0 0 300 250" width="300" height="250" style="overflow:visible;display:block"><rect x="10" y="84" width="280" height="166" fill="#16384A"/>` +
      `<rect class="lit" x="28" y="124" width="150" height="92" rx="6" fill="#F6F0E2"/><rect x="28" y="124" width="150" height="92" rx="6" fill="none" stroke="#9FB3BC" stroke-width="4"/>` +
      `<path d="M64 216v-26h78v26M103 190v-9" fill="none" stroke="#0B222E" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M85 181a18 13 0 0 1 36 0z" fill="#B8913F"/>` +
      `<rect x="204" y="124" width="66" height="126" rx="6" fill="#0B222E" stroke="#9FB3BC" stroke-width="4"/><circle cx="216" cy="190" r="4" fill="#D4A94B"/>` +
      `<rect x="4" y="16" width="292" height="58" rx="8" fill="#071822" stroke="#2B4A59" stroke-width="3"/><text x="150" y="58" text-anchor="middle" direction="rtl" font-family="EW Board" font-size="42" fill="#F3F5F6">برجر هاوس</text>${s.join('')}</svg>`;
  })();
  V.say = function (tl, el, t, o) {
    o = o || {};
    const w = el.querySelectorAll('.wd').length ? el.querySelectorAll('.wd') : [el];
    gsap.set(w, { opacity: 0 });
    K.cascade(tl, w, t, { y: o.y || 56, gap: o.gap || 0.09, dur: 0.3 });
  };
  V.hush = function (tl, el, t) {
    tl.to(el, { y: -46, duration: 0.18, ease: 'power3.in' }, t);
    tl.to(el, { opacity: 0, duration: 0.14, ease: 'none' }, t + 0.04);
  };
  V.pop = function (tl, el, t, o) {
    o = o || {};
    gsap.set(el, { opacity: 0 });
    tl.set(el, { opacity: 1 }, t);
    tl.fromTo(el, { scale: o.s || 0.86, y: o.y || 0 }, { scale: 1, y: 0, duration: o.d || 0.34, ease: o.e || 'back.out(1.5)', immediateRender: false }, t);
  };
  V.rise = function (tl, el, t, o) {
    o = o || {};
    gsap.set(el, { opacity: 0 });
    tl.set(el, { opacity: 1 }, t);
    tl.fromTo(el, { y: o.y || 420 }, { y: 0, duration: o.d || 0.5, ease: 'power4.out', immediateRender: false }, t);
  };
  // a tap: the ring lands, the thing gives a little
  V.tap = function (tl, parent, x, y, t, el) {
    const r = document.createElement('i');
    r.className = 'tapr'; r.style.left = x + 'px'; r.style.top = y + 'px';
    parent.appendChild(r);
    tl.fromTo(r, { scale: 1.5, opacity: 0 }, { scale: 0.7, opacity: 1, duration: 0.18, ease: 'power3.in', immediateRender: false }, t - 0.18);
    tl.to(r, { scale: 1.6, opacity: 0, duration: 0.36, ease: 'power2.out' }, t);
    if (el) { tl.to(el, { scale: 0.96, duration: 0.09, ease: 'power2.out' }, t - 0.04); tl.to(el, { scale: 1, duration: 0.2, ease: 'back.out(2)' }, t + 0.06); }
  };
  V.type = function (tl, el, text, t, dur) {
    const o = { n: 0 };
    el.textContent = '';
    tl.fromTo(o, { n: 0 }, { n: text.length, duration: dur, ease: 'none', immediateRender: false, onUpdate: () => { el.textContent = text.slice(0, Math.round(o.n)); } }, t);
  };
  V.scramble = function (tl, el, text, t, dur) {
    const A = 'ACDEFGHJKMNPQRTVWXY34679', o = { n: 0 };
    el.textContent = '······';
    tl.fromTo(o, { n: 0 }, { n: 1, duration: dur, ease: 'none', immediateRender: false, onUpdate: () => {
      const k = Math.floor(o.n * 24);
      el.textContent = text.split('').map((c, i) => (o.n >= (i + 1) / text.length ? c : A[(k * 7 + i * 11) % A.length])).join('');
    } }, t);
  };
  // a dotted arc from a to b, lit dot by dot
  V.arc = function (tl, parent, a, b, lift, n, t, dur) {
    const out = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n, d = document.createElement('i');
      d.className = 'pt';
      d.style.left = ((1 - u) * (1 - u) * a[0] + 2 * u * (1 - u) * (a[0] + b[0]) / 2 + u * u * b[0]) + 'px';
      d.style.top = ((1 - u) * (1 - u) * a[1] + 2 * u * (1 - u) * (Math.min(a[1], b[1]) - lift) + u * u * b[1]) + 'px';
      parent.appendChild(d); out.push(d);
      tl.set(d, { opacity: 1 }, t + dur * u);
    }
    return out;
  };
  // a figure comes apart into dust
  V.dust = function (tl, parent, fig, x, t, seed) {
    const r = K.rng(seed);
    for (let i = 0; i < 46; i++) {
      const d = document.createElement('i'), h = r();
      d.className = 'du'; d.style.left = (x - 4 + (r() - 0.5) * (h > 0.8 ? 46 : 26)) + 'px'; d.style.top = (-6 - h * 226) + 'px';
      parent.appendChild(d);
      const s = t + (1 - h) * 0.3;
      tl.set(d, { opacity: 1 }, s);
      tl.to(d, { x: -40 - r() * 150, y: -30 - r() * 130, scale: 0.4 + r() * 0.6, duration: 0.9 + r() * 0.5, ease: 'power2.out' }, s);
      tl.to(d, { opacity: 0, duration: 0.5, ease: 'none' }, s + 0.6 + r() * 0.3);
    }
    tl.to(fig, { opacity: 0, duration: 0.3, ease: 'none' }, t);
  };
  V.TICKET = (o) => `<div class="top"><b>${o.t || 'بطاطس هدية'}</b><span>${o.r || 'باسم أحمد'}</span></div><div class="cd">85VA4D</div><div class="cut"></div><div class="days"><b class="dn">${o.d || 'صالح 14 يوم'}</b><div class="d14" data-d14></div></div>`;
  V.FROM = (n, h) => `<div class="fr"><span class="av" data-mark></span>${n || 'نور · برجر هاوس'}<small>${h || 'WhatsApp'}</small></div>`;
  window.V = V;
})();
