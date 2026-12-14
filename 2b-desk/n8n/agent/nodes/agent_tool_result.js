// =====================================================================
// NODE: Code: Agent Tool Result
// What the tool answered goes back to the model as the call's output, and
// into the turn's steps (Format & Chunk reads them for the allowed links).
// A tool that failed answers {"error": …}, so the model can correct itself.
// A product search or a product's details come back as short lines instead
// of JSON (the model reads the same facts in about half the tokens).
// V6 (CONFIG.short_details): a product's details are shortened further: the
// spec sheet as "key: value" without empty values or what the specs line
// already says, and the description, marketing and options capped.
// V9: the search answers {total, kind, items} for a catalog of every kind of
// product: how many match, an appliance's main specs (key_specs), the warranty, "no photos" (V9.1),
// whether its price was already told; or {nothing_found, kinds_we_sell}.
// Then the next waiting tool call runs, or the model is asked again.
// =====================================================================
const st = firstOf('Turn State');
const loop = obj(st.agent_loop);
const items = $input.all().map((i) => obj(i.json)).filter((x) => Object.keys(x).length);

const money = (v) => { const x = Number(v); return v != null && v !== '' && Number.isFinite(x) ? Math.round(x).toLocaleString('en-US') : ''; };
const words = (v) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(compact(v)) : String(v)).replace(/\s+/g, ' ').trim();
const join = (parts, sep) => parts.map((p) => String(p == null ? '' : p).trim()).filter(Boolean).join(sep);
const priceOf = (price, before, pct, currency) => {
  const now = money(price);
  if (!now) return '';
  const was = money(before);
  return now + ' ' + (currency || 'EGP') + (was && was !== now ? ' (was ' + was + (num(pct) ? ', -' + Math.round(num(pct)) + '%' : '') + ')' : '');
};
const specsOf = (p) => join([
  join([p.cpu_family, p.cpu_model], ' '),
  p.ram_gb ? p.ram_gb + 'GB RAM' : '',
  p.storage_gb ? join([p.storage_gb + 'GB', p.storage_type], ' ') : '',
  join([p.gpu_model, p.gpu_vram_gb ? p.gpu_vram_gb + 'GB' : ''], ' '),
  join([p.screen_size_in ? p.screen_size_in + '"' : '', p.screen_res, p.screen_hz ? p.screen_hz + 'Hz' : '', p.screen_panel], ' '),
  p.os_name, p.color,
], ', ');
// find_products: one line per product, best match first
const productLine = (p) => join([
  '#' + p.id + ' ' + str(p.name),
  p.brand && !str(p.name).toLowerCase().includes(str(p.brand).toLowerCase()) ? p.brand : '',
  p.category,
  priceOf(p.price, p.price_before, p.discount_pct),
  specsOf(p),
  str(p.key_specs),
  p.in_stock === false ? 'OUT OF STOCK' : 'in stock',
  p.warranty ? 'warranty ' + str(p.warranty) : '',
  p.no_photos ? 'no photos' : '',
  p.above_budget ? 'above budget by ' + money(p.overshoot_egp) + ' EGP' : '',
  p.price_told ? 'price already told: do not repeat it unless they ask' : '',
], ' | ');
// V6: the search widens itself; what it added is listed apart, with what differs
function listText(r, head) {
  if (!r.length) return 'No product matches this search.';
  const exact = r.filter((p) => !obj(p).widened);
  const close = r.filter((p) => obj(p).widened);
  const groups = {};
  for (const p of close) (groups[str(obj(p).widened)] = groups[str(obj(p).widened)] || []).push(p);
  return join([
    exact.length ? (head || 'Matches, best first:') + '\n' + exact.map((p) => productLine(obj(p))).join('\n') : 'No exact match.',
    ...Object.entries(groups).map(([why, ps]) => 'Close, but ' + why + ' (the search already widened itself):\n'
      + ps.map((p) => productLine(obj(p))).join('\n')),
  ], '\n');
}
function searchText(r, args) {
  if (Array.isArray(r)) return listText(r);
  const o = obj(r);
  // V9
  if (Array.isArray(o.items)) {
    const shown = o.items.filter((p) => !obj(p).widened).length;
    const total = num(o.total);
    const sort = str(obj(args).sort).toLowerCase();
    const order = sort === 'cheapest' ? 'cheapest first' : ['priciest', 'dearest', 'highest'].includes(sort) ? 'dearest first' : 'best first';
    const head = (total > shown ? total + ' in stock match' + (o.kind ? ' (' + str(o.kind) + ')' : '') + '; the top ones here, ' + order + ':'
      : 'Matches' + (o.kind ? ' (' + str(o.kind) + ')' : '') + ', ' + order + ':');
    return listText(o.items, head);
  }
  if (o.nothing_found) {
    return 'NOTHING_FOUND: no product of this kind or with these words. Say so plainly in one line; never offer something we do not sell.'
      + (o.kinds_we_sell ? '\nWhat we sell: ' + str(o.kinds_we_sell) : '');
  }
  if (o.nothing_in_budget) {
    return join(['NOTHING_IN_BUDGET: ' + str(o.instruction), 'Cheapest available:',
      ...arr(o.cheapest_available).map((p) => productLine(obj(p)))], '\n');
  }
  return null;
}
// V6: shorter details
const SHORT = typeof CONFIG !== 'undefined' && !!obj(CONFIG).short_details;
const EMPTY = /^(n\/?a|na|null|undefined|-+|—|\.)$/i;
const clip = (v, max) => {
  const t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.\-–]+$/, '') + '…';
};
// any value as plain "key: value; key: value" text, empty values left out, each value capped
function plain(v, each) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map((x) => plain(x, each)).filter(Boolean).join('; ');
  if (typeof v === 'object') {
    return Object.entries(v).map(([k, x]) => { const s = plain(x, each); return s ? k + ': ' + s : ''; }).filter(Boolean).join('; ');
  }
  const s = String(v).replace(/\s+/g, ' ').trim();
  return !s || EMPTY.test(s) ? '' : clip(s, each);
}
// the spec sheet without what was already said (known) and without a value said twice
function specSheet(specs, known) {
  if (!specs || typeof specs !== 'object' || Array.isArray(specs)) return clip(plain(specs, 100), 1200);
  const said = String(known || '').toLowerCase();
  const seen = new Set();
  const parts = [];
  for (const [k, v] of Object.entries(specs)) {
    const s = plain(v, 100);
    const low = s.toLowerCase();
    if (!s || (low.length >= 4 && (said.includes(low) || seen.has(low)))) continue;
    seen.add(low);
    parts.push(k + ': ' + s);
  }
  return clip(parts.join('; '), 1200);
}
// product_details: the spec sheet as labelled lines
function detailsText(d) {
  const o = obj(d);
  if (!o.product_id || o.error) return null;
  const parsed = obj(o.parsed);
  const sent = obj(o.already_sent_to_this_customer);
  const price = o.price === 'ALREADY_STATED'
    ? 'price: ALREADY_STATED. ' + str(o.price_instruction)
    : join(['price: ' + priceOf(o.price, o.price_before, o.discount_pct, o.currency),
      o.installment ? 'installments: ' + words(o.installment) : '', str(o.price_instruction)], ' | ');
  const head = join(['#' + o.product_id + ' ' + str(o.name), o.brand, o.category,
    o.in_stock === false ? 'OUT OF STOCK' : join(['in stock', o.stock_label], ' ')], ' | ');
  const specs = 'specs: ' + join([parsed.cpu, parsed.ram_gb ? parsed.ram_gb + 'GB RAM' : '', parsed.storage, parsed.gpu, parsed.screen, parsed.os, parsed.color], ', ');
  const sent_line = 'photos stored: ' + num(o.images_count) + ' | already sent to this customer: price ' + (sent.price ? 'yes' : 'no')
    + ', link ' + (sent.link ? 'yes' : 'no') + ', photos ' + (sent.images ? 'yes' : 'no');
  if (SHORT) {
    const warranty = plain(o.warranty, 150);
    const sheet = specSheet(o.specs, head + '\n' + specs + '\n' + warranty);
    const options = clip(plain(o.options, 80), 300);
    const description = clip(plain(o.description, 2000), 350);
    const marketing = clip(plain(o.marketing, 150), 300);
    return join([
      head, specs,
      sheet ? 'spec sheet: ' + sheet : '',
      price,
      warranty ? 'warranty: ' + warranty : '',
      options ? 'options: ' + options : '',
      description ? 'description: ' + description : '',
      marketing ? 'marketing: ' + marketing : '',
      sent_line,
    ], '\n');
  }
  return join([
    head, specs,
    o.specs ? 'spec sheet: ' + words(o.specs) : '',
    price,
    o.warranty ? 'warranty: ' + words(o.warranty) : '',
    o.options ? 'options: ' + words(o.options) : '',
    o.description ? 'description: ' + words(o.description) : '',
    o.marketing ? 'marketing: ' + words(o.marketing) : '',
    sent_line,
  ], '\n');
}
const LINES = {
  find_products: (x) => (x.results !== undefined ? searchText(parseJson(x.results, x.results), st.tool_args) : null),
  product_details: (x) => (x.details !== undefined ? detailsText(parseJson(x.details, x.details)) : null),
};

let observation;
if (!items.length) observation = JSON.stringify({ error: 'the tool gave no answer' });
else if (items.length === 1 && items[0].error != null) {
  const e = items[0].error;
  observation = JSON.stringify({ error: str(typeof e === 'string' ? e : obj(e).message || JSON.stringify(e)).slice(0, 500) || 'the tool failed' });
} else {
  let lines = null;
  try { lines = items.length === 1 && LINES[st.next] ? LINES[st.next](items[0]) : null; } catch (e) { lines = null; }
  observation = lines || JSON.stringify(compact(items.length === 1 ? items[0] : items));
}

const input = arr(loop.input).concat([{ type: 'function_call_output', call_id: st.call_id, output: observation }]);
const steps = arr(loop.steps).concat([{ action: { tool: st.next, toolInput: st.tool_args }, observation }]);
const pending = arr(loop.pending);
if (pending.length) {
  const [head, ...rest] = pending;
  return [{
    json: {
      next: head.name, tool_args: head.args, call_id: head.call_id,
      agent_loop: { ...loop, input, steps, pending: rest },
    },
  }];
}
return [{ json: { next: 'again', agent_loop: { ...loop, input, steps, pending: [] } } }];
