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
// =====================================================================
// CONFIG (filled in by the build): photos (true on WhatsApp), input_node, shown (V7)
const fin = firstOf('Code: Agent Finish');
const src = firstOf(CONFIG.input_node);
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
      photos.push({ product_id: pid, force: /^(again|force|true|yes)$/i.test(again || '') });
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
