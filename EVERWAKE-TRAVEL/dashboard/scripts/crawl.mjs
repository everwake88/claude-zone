#!/usr/bin/env node
// Opens every kind of page and side panel a colleague can reach by clicking, and reports the ones that crash, print an error, scroll
// sideways, show "undefined", or are linked to somebody who may not open them. Run it on a demo database after changing a screen.
//   BASE=http://localhost:3400 PASSWORD=… npm run crawl -- layan en 1440        (username, language, width; EACH=3 opens three of every kind)
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
const base = process.env.BASE ?? 'http://localhost:3400', each = Number(process.env.EACH ?? 1), [user, lang = 'en', w = '1440'] = process.argv.slice(2);
if (!user || !process.env.PASSWORD) { console.error('usage: BASE=… PASSWORD=… npm run crawl -- <username> [en|ar] [width]     (needs Playwright with Chromium)'); process.exit(1); }
const b = await chromium.launch(), c = await b.newContext({ viewport: { width: Number(w), height: 900 } }); await c.addCookies([{ name: 'lang', value: lang, url: base }]);
const first = await c.newPage(); await first.goto(`${base}/login`); await first.fill('[name=username]', user); await first.fill('[name=password]', process.env.PASSWORD); await first.click('button[type=submit]'); await first.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 60000 });
const ID = /[0-9a-f]{8}-[0-9a-f-]{27}/g, FREE = /^(q|customer|tag|from|to|d|day|date|week|r|p|month|at|city)$/, seen = new Map(), todo = [], bad = []; let opened = 0, busy = 0; const t0 = Date.now();
/** two addresses are one kind when only the record, or a filter's value, differs */
const kind = (h) => { const u = new URL(h, base), q = [...u.searchParams].map(([k, v]) => { v = v.replace(ID, ':id'); return `${k}=${FREE.test(k) && v !== ':id' ? '*' : v}`; }).sort().join('&'); return u.pathname.replace(ID, ':id') + (q ? `?${q}` : ''); };
const add = (h, from) => { if (!h?.startsWith('/') || /^\/(api|q|t|c|sp|i|p|chat|u|login|_next)(\/|$|\?)/.test(h)) return; h = h.split('#')[0]; const k = kind(h), had = seen.get(k) ?? new Set(); if (had.has(h) || had.size >= (k.includes(':id') ? each : 1) || seen.size >= 600) return; had.add(h); seen.set(k, had); opened++; todo.push([h, from]); };
add('/', 'start');
await Promise.all(Array.from({ length: 5 }, async () => {
  const p = await c.newPage(); let l = []; p.on('pageerror', (e) => l.push(e.message.slice(0, 160))); p.on('console', (m) => m.type() === 'error' && l.push(m.text().slice(0, 160)));
  while (todo.length || busy) {
    const job = todo.shift(); if (!job) { await new Promise((r) => setTimeout(r, 50)); continue; } busy++; const [h, from] = job; l = [];
    try {
      const r = await p.goto(base + h, { waitUntil: 'load', timeout: 20000 }); await p.waitForTimeout(120); const sent = () => /[?&]no=/.test(p.url());
      if (sent() || await p.evaluate(() => !!document.querySelector('meta[http-equiv=refresh]')).catch(() => true)) { await p.waitForURL(/[?&]no=/, { timeout: 4000 }).catch(() => {}); await p.waitForLoadState('load'); await p.waitForTimeout(150); }
      if (sent()) l.push('a visible link leads to a refusal'); if (r.status() >= 400) l.push(`HTTP ${r.status()}`);
      const o = await p.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, text: document.body.innerText, links: [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')), src: [...document.querySelectorAll('a[href], img[src]')].map((a) => a.getAttribute('href') ?? a.getAttribute('src')) }));
      if (/This page could not load|تعذر فتح هذه الصفحة|Application error/.test(o.text)) l.push('the error page'); const odd = o.text.match(/.{0,40}\b(undefined|NaN|Invalid Date|\[object Object\]).{0,20}/)?.[0]; if (odd) l.push(`reads: ${odd}`);
      if (o.over > 0) l.push(`scrolls sideways by ${o.over}px`); const dead = o.src.find((x) => /\/(null|undefined)(\b|$)|=(null|undefined)(&|$)/.test(x)); if (dead) l.push(`dead link ${dead}`); o.links.forEach((n) => add(n, h));
    } catch (e) { l.push(e.message.slice(0, 160)); }
    if (l.length) bad.push(`✗ ${h}   (linked from ${from})\n    ${[...new Set(l)].join('\n    ')}`); busy--;
  }
}));
await b.close(); bad.forEach((x) => console.log(x)); console.log(`${user}, ${lang}, ${w}px: ${opened} pages and panels of ${seen.size} kinds opened in ${Math.round((Date.now() - t0) / 1000)} s, ${bad.length} with a problem`); process.exit(bad.length ? 1 : 0);
