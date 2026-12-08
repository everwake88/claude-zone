// V5: the reply comes from Code: Reply Tags (its hidden tags taken out), each [[link:ID]]
// becomes the link Postgres: Reply Actions returned for it, and what the tags did is
// listed like tool calls (so the allowed links and the tools used read as before).
const $agent = (() => {
  const fin = $('Code: Agent Finish').first().json;
  let tags = null;
  let done = {};
  try { tags = $('Code: Reply Tags').first().json; } catch (e) { tags = null; }
  try { done = $('Postgres: Reply Actions').first().json.done || {}; } catch (e) { done = {}; }
  if (!tags) return fin;
  if (typeof done === 'string') { try { done = JSON.parse(done); } catch (e) { done = {}; } }
  const steps = (fin.intermediateSteps || []).slice();
  const linkOf = done.links || {};
  const output = String(tags.text || '')
    .replace(/[ \t]*\[\[link:(\d+)\]\][ \t]*/g, (m, id) => {
      const r = linkOf[id] || { status: 'error', reason: 'not done' };
      steps.push({ action: { tool: 'get_product_link', toolInput: { product_id: Number(id), from: 'tag' } }, observation: JSON.stringify(r) });
      return r.url ? '\n' + r.url + '\n' : '';
    })
    .replace(/\[\[[^\]]*\]\]/g, '')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  for (const p of done.photos || []) {
    steps.push({ action: { tool: 'send_product_photos', toolInput: { product_id: p.product_id, from: 'tag' } }, observation: JSON.stringify(p.result || {}) });
  }
  for (let i = 0; i < (Number(done.saves) || 0); i++) {
    steps.push({ action: { tool: 'update_customer_profile', toolInput: { from: 'tag' } }, observation: '{"status":"saved"}' });
  }
  return { ...fin, output, intermediateSteps: steps };
})();
