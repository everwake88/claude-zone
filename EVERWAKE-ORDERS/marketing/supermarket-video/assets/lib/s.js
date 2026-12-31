/* The supermarket film's helpers, over kit.js: drawn products, the shelf whose products wear
   their stock number, the shop front, the customer's page and small motion helpers. */
(function () {
  const S = {}, K = window.Kit;

  /* ---------- products: a 120 x 160 box, standing on y = 160 ---------- */
  const tx = (t, y, s, c) => `<text x="60" y="${y}" text-anchor="middle" direction="rtl" font-family="EW Board" font-size="${s}" fill="${c || '#fff'}">${t}</text>`;
  const sh = (d) => `<path d="${d}" fill="#0B222E" opacity=".1"/>`;
  const pack = (c, band, t, s) => `<path d="M24 58q0-8 6-10l4-14h52l4 14q6 2 6 10v94q0 8-8 8H32q-8 0-8-8z" fill="${c}"/><path d="M34 34h52l2 7H32z" fill="#0B222E" opacity=".16"/><rect x="24" y="82" width="72" height="44" fill="${band}"/>${tx(t, 114, s || 32)}${sh('M84 48h6q6 2 6 10v94q0 8-8 8h-8z')}`;
  const bottle = (c, cap, lab, t, s) => `<rect x="49" y="8" width="22" height="16" rx="4" fill="${cap}"/><path d="M51 24h18v14q18 8 18 28v84q0 10-10 10H43q-10 0-10-10V66q0-20 18-28z" fill="${c}"/><rect x="33" y="84" width="54" height="44" fill="${lab}"/>${tx(t, 115, s || 30)}<path d="M41 66q0-14 10-20" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round" opacity=".5"/>`;
  const tom = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#D2402F"/><path d="M${x - r * .55} ${y - r * .5}q${r * .3}-${r * .35} ${r * .7}-${r * .3}" stroke="#EE7A62" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M${x} ${y - r * .72}l-9-5m9 5l9-5m-9 5v-9" stroke="#3F7F3A" stroke-width="5" stroke-linecap="round"/>`;
  const loaf = (y) => `<ellipse cx="60" cy="${y}" rx="52" ry="13" fill="#C98F4A"/><ellipse cx="60" cy="${y - 4}" rx="52" ry="12" fill="#E3B473"/><path d="M26 ${y - 6}q12-6 26-5M66 ${y - 4}q14 2 26-2" stroke="#C98F4A" stroke-width="3" fill="none" stroke-linecap="round"/>`;
  const ART = {
    milk: `<path d="M24 60L38 34h44l14 26v92q0 8-8 8H32q-8 0-8-8z" fill="#F4F8FA"/><path d="M24 60l14-26h44l14 26z" fill="#D5E1E8"/><rect x="38" y="18" width="44" height="18" rx="3" fill="#F4F8FA"/><rect x="24" y="86" width="72" height="46" fill="#2C6CA6"/>${tx('لبن', 120, 38)}${sh('M82 60h14v92q0 8-8 8h-6z')}`,
    yogurt: `<path d="M26 88h68l-7 66q-1 6-7 6H40q-6 0-7-6z" fill="#F8F9F6"/><rect x="21" y="78" width="78" height="12" rx="6" fill="#B9C7CE"/><path d="M28 104h64l-4 36H32z" fill="#6FA9CF"/>${tx('زبادي', 129, 25)}`,
    cheese: `<rect x="16" y="104" width="88" height="56" rx="8" fill="#F1C445"/><rect x="16" y="104" width="88" height="14" rx="7" fill="#D9A52A"/>${tx('جبنة', 149, 30, '#5A3D08')}`,
    eggs: `<g fill="#EBCFA9"><ellipse cx="26" cy="112" rx="15" ry="20"/><ellipse cx="60" cy="112" rx="15" ry="20"/><ellipse cx="94" cy="112" rx="15" ry="20"/></g><path d="M22 100q2-6 6-6M56 100q2-6 6-6M90 100q2-6 6-6" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none" opacity=".7"/><path d="M6 118h108l-6 38q-1 4-5 4H17q-4 0-5-4z" fill="#7F938A"/>${tx('بيض', 149, 26)}`,
    bread: `${loaf(147)}${loaf(127)}${loaf(107)}${loaf(87)}`,
    tomato: `${tom(32, 132, 27)}${tom(88, 132, 27)}${tom(60, 96, 27)}`,
    oil: bottle('#E6AE2E', '#3F7F3A', '#3F7F3A', 'زيت', 34),
    water: bottle('#A9D3E8', '#2C6CA6', '#2C6CA6', 'مية', 34),
    rice: pack('#F2EFE6', '#B5332B', 'رز', 38),
    sugar: pack('#E8EDF2', '#6A4C93', 'سكر', 36),
    pasta: pack('#EFC04E', '#1F4E79', 'مكرونة', 25),
    tea: `<rect x="24" y="80" width="72" height="80" rx="4" fill="#A82C25"/><rect x="24" y="80" width="72" height="16" rx="4" fill="#D4A94B"/>${tx('شاي', 139, 36)}${sh('M84 80h12v80H84z')}`,
    juice: `<path d="M72 46l8-26 10 3" stroke="#F4F8FA" stroke-width="5" fill="none" stroke-linecap="round"/><rect x="30" y="46" width="60" height="114" rx="6" fill="#E5822B"/><circle cx="60" cy="78" r="17" fill="#F6B65B"/><path d="M60 78V63M60 78l13-7M60 78l13 8M60 78v15M60 78l-13 8M60 78l-13-7" stroke="#E5822B" stroke-width="3"/>${tx('عصير', 134, 27)}`,
    soap: `<rect x="18" y="52" width="84" height="108" rx="5" fill="#2B6B8F"/><circle cx="60" cy="86" r="24" fill="#F4F8FA"/><path d="M46 88q8-14 16 0t14-2" stroke="#2B6B8F" stroke-width="5" fill="none" stroke-linecap="round"/>${tx('مسحوق', 144, 27)}`,
    biscuit: `<rect x="12" y="116" width="96" height="44" rx="6" fill="#7A4326"/><path d="M12 122l-6-4v36l6-2zM108 122l6-4v36l-6-2z" fill="#5C3019"/>${tx('بسكوت', 148, 28, '#F6E3C5')}`,
  };
  S.INFO = { milk: ['لبن', 45, 'لتر'], bread: ['عيش بلدي', 15, 'كيس'], eggs: ['بيض', 55, '10 بيضات'], tomato: ['طماطم', 20, 'كيلو'], yogurt: ['زبادي', 9, 'علبة'], cheese: ['جبنة بيضا', 60, 'علبة'],
    oil: ['زيت', 85, 'لتر'], rice: ['رز', 34, 'كيلو'], sugar: ['سكر', 32, 'كيلو'], pasta: ['مكرونة', 14, 'كيس'], tea: ['شاي', 48, 'علبة'], juice: ['عصير', 22, 'علبة'], soap: ['مسحوق', 95, 'علبة'], biscuit: ['بسكوت', 10, 'باكو'], water: ['مية', 8, 'إزازة'] };
  S.prod = (id, h) => `<svg class="pr" viewBox="0 0 120 160" width="${h * 0.75}" height="${h}">${ART[id]}</svg>`;

  /* ---------- the shelf: rows of [id, how many facings]; every group has a rail tag ---------- */
  S.shelf = function (el, rows, h) {
    h = h || 128;
    el.classList.add('shelf');
    el.innerHTML = rows.map((r) => `<div class="srow">${r.map(([id, n, num]) =>
      `<div class="grp" data-g="${id}"><div class="its">${Array.from({ length: n }, () => `<span class="it">${S.prod(id, h)}</span>`).join('')}</div><i class="ptag">${S.INFO[id][1]} ج</i><b class="ntg">${num == null ? '' : num}</b></div>`).join('')}</div>`).join('');
  };

  /* ---------- the shop front, 330 x 270 units ---------- */
  S.FRONT = (() => {
    const s = [];
    for (let i = 0; i < 9; i++) s.push(`<path d="M${i * 36.67} 78h36.67v24a18.3 15 0 0 1-36.67 0z" fill="${i % 2 ? '#F3F5F6' : '#237A4B'}"/>`);
    const row = (y, ids) => ids.map((id, i) => `<g transform="translate(${36 + i * 33} ${y - 40}) scale(.25)">${ART[id]}</g>`).join('') + `<path d="M30 ${y}h172" stroke="#9FB3BC" stroke-width="3"/>`;
    return `<svg viewBox="0 0 330 270" width="330" height="270" style="overflow:visible;display:block"><rect x="10" y="86" width="310" height="184" fill="#16384A"/>` +
      `<rect x="26" y="116" width="180" height="122" rx="5" fill="#F6F0E2"/>${row(172, ['milk', 'oil', 'juice', 'rice', 'tea'])}${row(222, ['pasta', 'soap', 'sugar', 'water', 'yogurt'])}<rect x="26" y="116" width="180" height="122" rx="5" fill="none" stroke="#9FB3BC" stroke-width="4"/>` +
      `<rect x="228" y="122" width="74" height="148" rx="5" fill="#0B222E" stroke="#9FB3BC" stroke-width="4"/><circle cx="240" cy="198" r="4" fill="#D4A94B"/>` +
      `<rect x="2" y="14" width="326" height="64" rx="8" fill="#237A4B"/><text x="165" y="60" text-anchor="middle" direction="rtl" font-family="EW Board" font-size="43" fill="#fff">ماركت العيلة</text>${s.join('')}</svg>`;
  })();
  // the shop's carrier bag, 220 x 250
  S.BAG = `<svg viewBox="0 0 220 250" width="100%" height="100%" style="overflow:visible;display:block"><path d="M70 62V34q0-26 40-26t40 26v28" fill="none" stroke="#1A5E39" stroke-width="9" stroke-linecap="round"/><path d="M14 58h192l-12 184q-1 8-9 8H35q-8 0-9-8z" fill="#237A4B"/><path d="M168 58h38l-12 184q-1 8-9 8h-25z" fill="#0B222E" opacity=".12"/></svg>`;

  /* ---------- the customer's page on the phone (430 wide) ---------- */
  S.card = (id) => { const [n, p, u] = S.INFO[id]; return `<div class="pc" data-p="${id}"><div class="pa">${S.prod(id, 116)}</div><b>${n}</b><span>${u}</span><em>${p} ج</em><i class="pl"><s>+</s><u>1</u></i></div>`; };
  S.page = () => `<div class="mkp"><div class="mh"><b>ماركت العيلة</b><span>توصيل واستلام</span></div><div class="mt"><i class="on">الأساسيات</i><i>ألبان</i><i>خضار</i><i>بقالة</i><i>منظفات</i></div>` +
    `<div class="mv"><div class="mg">${['milk', 'bread', 'eggs', 'tomato', 'yogurt', 'cheese', 'oil', 'rice', 'sugar', 'pasta', 'juice', 'tea', 'soap', 'biscuit'].map(S.card).join('')}</div></div>` +
    `<div class="mc"><span class="n">0</span><b>ابعت الطلب</b><em>0 ج</em></div></div>`;

  /* ---------- lettering ---------- */
  // data-h="line one|*gold words* here"; Latin words are isolated so they never flip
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
  S.N = 15;
  S.QR = (() => {
    const n = S.N, r = K.rng(41), out = [];
    const f = (x, y) => (x < 5 && y < 5 ? [x, y] : x >= n - 5 && y < 5 ? [x - n + 5, y] : x < 5 && y >= n - 5 ? [x, y - n + 5] : null);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const c = f(x, y), near = (x < 6 && y < 6) || (x >= n - 6 && y < 6) || (x < 6 && y >= n - 6);
      out.push(`<i${(c ? (c[0] === 0 || c[0] === 4 || c[1] === 0 || c[1] === 4 || (c[0] === 2 && c[1] === 2)) : !near && r() > 0.46) ? '' : ' class="o"'}></i>`);
    }
    return out.join('');
  })();
  S.mount = function (R) {
    R.querySelectorAll('[data-h]').forEach((e) => { e.classList.add('sh'); e.innerHTML = words(e.getAttribute('data-h')); });
    R.querySelectorAll('[data-vq]').forEach((e) => { e.innerHTML = S.QR; e.classList.add('vq'); e.style.gridTemplateColumns = `repeat(${S.N},1fr)`; });
    R.querySelectorAll('[data-front]').forEach((e) => { e.innerHTML = S.FRONT; });
    R.querySelectorAll('[data-bag]').forEach((e) => { e.innerHTML = S.BAG; });
    R.querySelectorAll('[data-page]').forEach((e) => { e.innerHTML = S.page(); });
    R.querySelectorAll('[data-prod]').forEach((e) => { const [id, h] = e.getAttribute('data-prod').split(':'); e.innerHTML = S.prod(id, +h); });
    // numbers on tags and badges sit over the product or the page on purpose
    R.querySelectorAll('.pl, .mc, .ntg').forEach((e) => e.setAttribute('data-layout-allow-overlap', ''));
    K.mount(R);
  };

  /* ---------- motion ---------- */
  S.say = function (tl, el, t, o) {
    o = o || {};
    const w = el.querySelectorAll('.wd').length ? el.querySelectorAll('.wd') : [el];
    gsap.set(w, { opacity: 0 });
    K.cascade(tl, w, t, { y: o.y || 50, gap: o.gap || 0.09, dur: 0.3 });
  };
  S.hush = function (tl, el, t) {
    tl.to(el, { y: -40, duration: 0.18, ease: 'power3.in' }, t);
    tl.to(el, { opacity: 0, duration: 0.14, ease: 'none' }, t + 0.04);
  };
  S.pop = function (tl, el, t, o) {
    o = o || {};
    gsap.set(el, { opacity: 0 });
    tl.set(el, { opacity: 1 }, t);
    tl.fromTo(el, { scale: o.s || 0.86, y: o.y || 0 }, { scale: 1, y: 0, duration: o.d || 0.32, ease: o.e || 'back.out(1.5)', immediateRender: false }, t);
  };
  // in from the left, the way the film's current runs
  S.slide = function (tl, el, t, o) {
    o = o || {};
    gsap.set(el, { opacity: 0 });
    tl.set(el, { opacity: 1 }, t);
    tl.fromTo(el, { x: o.x == null ? -700 : o.x, y: o.y || 0 }, { x: 0, y: 0, duration: o.d || 0.5, ease: 'power4.out', immediateRender: false }, t);
  };
  S.tap = function (tl, parent, x, y, t, el) {
    const r = document.createElement('i');
    r.className = 'tapr'; r.style.left = x + 'px'; r.style.top = y + 'px'; parent.appendChild(r);
    tl.fromTo(r, { scale: 1.5, opacity: 0 }, { scale: 0.7, opacity: 1, duration: 0.18, ease: 'power3.in', immediateRender: false }, t - 0.18);
    tl.to(r, { scale: 1.6, opacity: 0, duration: 0.36, ease: 'power2.out' }, t);
    if (el) { tl.to(el, { scale: 0.95, duration: 0.09, ease: 'power2.out' }, t - 0.04); tl.to(el, { scale: 1, duration: 0.2, ease: 'back.out(2)' }, t + 0.06); }
  };
  S.type = function (tl, el, text, t, dur) {
    const o = { n: 0 };
    el.textContent = '';
    tl.fromTo(o, { n: 0 }, { n: text.length, duration: dur, ease: 'none', immediateRender: false, onUpdate: () => { el.textContent = text.slice(0, Math.round(o.n)); } }, t);
  };
  // a thing thrown from a to b (parent px) along a lifted arc, then gone
  S.throw = function (tl, parent, html, a, b, t, o) {
    o = o || {};
    const e = document.createElement('div'), d = o.d || 0.5, lift = o.lift || 160;
    e.className = 'fly'; e.innerHTML = html; parent.appendChild(e);
    gsap.set(e, { opacity: 0, x: a[0], y: a[1], xPercent: -50, yPercent: -50 });
    tl.set(e, { opacity: 1 }, t);
    tl.fromTo(e, { x: a[0], rotation: 0, scale: o.s0 || 1 }, { x: b[0], rotation: o.r == null ? 14 : o.r, scale: o.s1 || 1, duration: d, ease: 'none', immediateRender: false }, t);
    const top = Math.min(a[1], b[1]) - lift, up = d * 0.45;
    tl.fromTo(e, { y: a[1] }, { y: top, duration: up, ease: 'power2.out', immediateRender: false }, t);
    tl.to(e, { y: b[1], duration: d - up, ease: 'power2.in' }, t + up);
    if (!o.keep) tl.set(e, { opacity: 0 }, t + d);
    return e;
  };
  // the price tag flips to the stock number
  S.num = function (tl, el, t) {
    const p = el.parentNode.querySelector('.ptag');
    gsap.set(el, { opacity: 0 });
    if (p) tl.set(p, { opacity: 0 }, t);
    tl.set(el, { opacity: 1 }, t);
    tl.fromTo(el, { y: 40, scale: 0.7 }, { y: 0, scale: 1, duration: 0.3, ease: 'back.out(1.7)', immediateRender: false }, t);
  };
  // one more in the basket: + turns into the count
  S.plus = function (tl, card, t) {
    tl.set(card.querySelector('.pl s'), { opacity: 0 }, t); tl.set(card.querySelector('.pl u'), { opacity: 1 }, t);
  };
  // the number changes with a small knock
  S.tick = function (tl, el, v, t, c) {
    tl.set(el, { textContent: v }, t);
    tl.fromTo(el, { y: c === 'up' ? 16 : -16 }, { y: 0, duration: 0.24, ease: 'back.out(2.4)', immediateRender: false }, t);
  };
  S.arc = function (tl, parent, a, b, lift, n, t, dur) {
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
  window.S = S;
})();
