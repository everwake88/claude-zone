// =====================================================================
// NODE: Code: Reply Tags
// Three actions are written by the model inside its reply instead of being
// called as tools (each tool call is one more paid round of the whole prompt):
//   [[photos:ID]] / [[photos:ID:again]]  send that product's photos (WhatsApp)
//   [[link:ID]]                          the product's link goes here
//   [[save:key=value|key=value]]         remember what was learned
//   [[shown:ID]]                         (V7) the reply gave this product's price:
//                                        it counts as told, the first is in focus
// They are read out here, before anything is sent; Postgres: Reply Actions
// does them all in one call, and the Format node puts each link in its
// place. The customer never sees a tag.
// V8 (CONFIG.auto_shown): a product whose price the reply gives counts as
// shown even when the model left out [[shown:ID]]: its price is matched
// against this turn's search lines and details and the product cards it
// read (prompt_node), so the next turn's cards hold what was talked about.
// V8 (CONFIG.tidy): no list bullets ("* ", "- ", "• ") and no lone "*"
// left on a line, so WhatsApp never shows a stray asterisk.
// V9.1 (CONFIG.photos_on_ask): when the customer's new messages ask for photos,
// every [[photos:ID]] in the reply sends them, even if they were sent before
// (the model no longer has to remember ":again").
// =====================================================================
// CONFIG (filled in by the build): photos (true on WhatsApp), input_node, shown (V7),
// auto_shown and prompt_node (V8), tidy (V8), photos_on_ask (V9.1)
const fin = firstOf('Code: Agent Finish');
const src = firstOf(CONFIG.input_node);
// "ابعتلي صوره", "عايز أشوف شكلها", "photos?": what they wrote, without the bracketed
// notes around it ([replying to your photo …], [Photo: …])
const askedPhotos = !!CONFIG.photos_on_ask && (() => {
  const t = String(src.incoming_text || '').replace(/\[[^\]]*\]/g, ' ');
  return /صور|\b(photos?|pics?|pictures?|images?|imgs?)\b/i.test(t)
    || /(ابعت|وري|عايز|عاوز|عايزه|عاوزه|ممكن|نفسي)\S*\s+(\S+\s+)?(اشوف|أشوف|شكل)/.test(t);
})();
const photos = [];
const links = [];
const saves = [];
const shown = [];
const tools = [];

const idOf = (v) => { const m = String(v == null ? '' : v).match(/\d+/); return m ? Number(m[0]) : null; };
// "30000", "30,000", "30 ألف", "30k" → 30000
const egp = (v) => {
  const s = String(v == null ? '' : v).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[,\s]/g, '');
  const m = s.match(/^(\d+(?:\.\d+)?)(k|ألف|الف|الاف|آلاف)?$/i);
  return m ? Math.round(Number(m[1]) * (m[2] ? 1000 : 1)) : null;
};
const KEYS = {
  stage: 'stage', category: 'category', budget_min: 'budget_min', budget_max: 'budget_max', budget: 'budget_max',
  use_cases: 'use_cases', uses: 'use_cases', use_case: 'use_cases', priorities: 'priorities', priority: 'priorities',
  asked: 'asked', asked_question_key: 'asked', question: 'asked',
  rejected: 'rejected_id', rejected_id: 'rejected_id', rejected_product_id: 'rejected_id',
  fact_key: 'fact_key', fact_value: 'fact_value',
};

function readSave(body) {
  const one = {};
  for (const part of String(body).split('|')) {
    const eq = part.indexOf('=');
    if (eq < 1) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    const val = part.slice(eq + 1).trim();
    if (!val) continue;
    if (key === 'fact') {
      const c = val.search(/[:：]/);
      if (c > 0 && val.slice(c + 1).trim()) saves.push({ fact_key: val.slice(0, c).trim().slice(0, 60), fact_value: val.slice(c + 1).trim().slice(0, 200) });
      continue;
    }
    const to = KEYS[key];
    if (!to) continue;
    if (to === 'budget_min' || to === 'budget_max') { const n = egp(val); if (n != null) one[to] = n; }
    else if (to === 'rejected_id') { const n = idOf(val); if (n != null) one[to] = n; }
    else one[to] = val.slice(0, 200);
  }
  if (one.fact_value != null && one.fact_key == null) delete one.fact_value;
  if (Object.keys(one).length) saves.push(one);
}

let text = String(fin.output == null ? '' : fin.output);
text = text.replace(/\[\[\s*([A-Za-z_]+)\s*[:：]([^\]]*)\]\]/g, (all, kind, body) => {
  const k = kind.toLowerCase();
  if (k === 'photos' || k === 'photo' || k === 'images') {
    const [id, again] = String(body).split(/[:：]/).map((s) => s.trim());
    const pid = idOf(id);
    if (CONFIG.photos && pid != null && !photos.some((p) => p.product_id === pid)) {
      photos.push({ product_id: pid, force: askedPhotos || /^(again|force|true|yes)$/i.test(again || '') });
      tools.push('send_product_photos');
    }
    return '';
  }
  if (k === 'link') {
    const pid = idOf(body);
    if (pid == null) return '';
    if (!links.includes(pid)) { links.push(pid); tools.push('get_product_link'); }
    return '[[link:' + pid + ']]';
  }
  if (k === 'shown' || k === 'show' || k === 'presented') {
    const pid = idOf(body);
    if (CONFIG.shown && pid != null && !shown.includes(pid)) shown.push(pid);
    return '';
  }
  if (k === 'save') {
    const before = saves.length;
    readSave(body);
    if (saves.length > before) tools.push('update_customer_profile');
    return '';
  }
  return '';
});
// photos go out the turn a product is presented, so it was shown even without the tag
if (CONFIG.shown) for (const p of photos) if (!shown.includes(p.product_id)) shown.push(p.product_id);
text = text.replace(/\[\[(?!link:\d+\]\])[^\]]*\]\]/g, '')
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// V8: products whose price this reply gives, from what the model read this turn
if (CONFIG.shown && CONFIG.auto_shown) {
  for (const id of pricesGiven(text, readSources())) if (!shown.includes(id)) shown.push(id);
}
if (CONFIG.tidy) text = tidy(text);

function readSources() {
  const parts = [];
  for (const s of (Array.isArray(fin.intermediateSteps) ? fin.intermediateSteps : [])) {
    const o = s && s.observation;
    if (typeof o === 'string') parts.push(o);
  }
  try {
    const p = firstOf(CONFIG.prompt_node || CONFIG.input_node);
    const all = String(p.agent_rest || '') + '\n' + String(p.agent_prompt || '');
    const m = all.match(/<PRODUCT_IN_FOCUS[^>]*>([\s\S]*?)<\/PRODUCT_IN_FOCUS>/);
    if (m) parts.push(m[1]);
  } catch (e) { /* no cards this turn */ }
  return parts;
}

// "#123 name | … | 23,199 EGP …" (search) / "price: 23,199 EGP" (details, cards):
// each product id with its price now (the first amount followed by EGP after its line starts)
function pricedProducts(parts) {
  const out = [];
  for (const part of parts) {
    let cur = null;
    for (const line of String(part).split('\n')) {
      const m = line.match(/^\s*#(\d+)\s/);
      if (m) { cur = { id: Number(m[1]), price: null }; out.push(cur); }
      if (!cur || cur.price != null) continue;
      const p = line.slice(m ? m[0].length : 0).match(/(?:^|[^\d,])(\d{1,3}(?:,\d{3})+|\d{3,})(?:\.\d+)?\s*(?:EGP|جنيه)/);
      if (p) cur.price = p[1].replace(/,/g, '');
    }
  }
  return out.filter((x) => x.price && Number(x.price) >= 100);
}

// The ids whose price appears in the reply, in the order the reply gives them.
function pricesGiven(reply, parts) {
  const flat = String(reply)
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/(\d)[,٬'\u00a0 ](?=\d{3}(?!\d))/g, '$1');
  const found = [];
  for (const p of pricedProducts(parts)) {
    if (found.some((f) => f.id === p.id)) continue;
    const at = flat.search(new RegExp('(?:^|\\D)' + p.price + '(?!\\d)'));
    if (at >= 0) found.push({ id: p.id, at });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.id);
}

// WhatsApp: a line never starts with a list bullet, and never keeps a lone "*".
function tidy(t) {
  return String(t).split('\n').map((line) => {
    let l = line;
    const star = /^\s*\*\s+/.test(l);
    l = l.replace(/^\s*(?:\*|-|•|–)\s+/, '');
    const count = (l.match(/\*/g) || []).length;
    if (count % 2 === 1) {
      // "* Acer Nitro V15* بمعالج …": the bullet was meant to open the bold
      if (star && /^[^*\s][^*]*\*/.test(l)) l = '*' + l;
      else { const i = l.lastIndexOf('*'); l = l.slice(0, i) + l.slice(i + 1); }
    }
    return l.replace(/[ \t]+$/, '');
  }).join('\n');
}

return [{
  json: {
    text,
    tools,
    actions: {
      customer_id: src.customer_id,
      batch_id: src.batch_id || null,
      photos,
      links,
      saves,
      ...(shown.length ? { shown } : {}),
    },
  },
}];
