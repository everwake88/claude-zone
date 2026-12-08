// =====================================================================
// NODE: Code: Agent Tool Result
// What the tool answered goes back to the model as the call's output, and
// into the turn's steps (Format & Chunk reads them for the allowed links).
// A tool that failed answers {"error": …}, so the model can correct itself.
// A product search or a product's details come back as short lines instead
// of JSON (the model reads the same facts in about half the tokens).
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
  p.in_stock === false ? 'OUT OF STOCK' : 'in stock',
  p.above_budget ? 'above budget by ' + money(p.overshoot_egp) + ' EGP' : '',
], ' | ');
function searchText(r) {
  if (Array.isArray(r)) return r.length ? 'Matches, best first:\n' + r.map((p) => productLine(obj(p))).join('\n') : 'No product matches this search.';
  const o = obj(r);
  if (o.nothing_in_budget) {
    return join(['NOTHING_IN_BUDGET: ' + str(o.instruction), 'Cheapest available:',
      ...arr(o.cheapest_available).map((p) => productLine(obj(p)))], '\n');
  }
  return null;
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
  return join([
    join(['#' + o.product_id + ' ' + str(o.name), o.brand, o.category,
      o.in_stock === false ? 'OUT OF STOCK' : join(['in stock', o.stock_label], ' ')], ' | '),
    'specs: ' + join([parsed.cpu, parsed.ram_gb ? parsed.ram_gb + 'GB RAM' : '', parsed.storage, parsed.gpu, parsed.screen, parsed.os, parsed.color], ', '),
    o.specs ? 'spec sheet: ' + words(o.specs) : '',
    price,
    o.warranty ? 'warranty: ' + words(o.warranty) : '',
    o.options ? 'options: ' + words(o.options) : '',
    o.description ? 'description: ' + words(o.description) : '',
    o.marketing ? 'marketing: ' + words(o.marketing) : '',
    'photos stored: ' + num(o.images_count) + ' | already sent to this customer: price ' + (sent.price ? 'yes' : 'no')
      + ', link ' + (sent.link ? 'yes' : 'no') + ', photos ' + (sent.images ? 'yes' : 'no'),
  ], '\n');
}
const LINES = {
  find_products: (x) => (x.results !== undefined ? searchText(parseJson(x.results, x.results)) : null),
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
