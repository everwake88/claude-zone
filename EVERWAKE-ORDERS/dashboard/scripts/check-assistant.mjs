// Talks to the assistant server (/mcp) the way ChatGPT and Claude do, with the official client:
//   node scripts/check-assistant.mjs [https://orders.everwake.tech/mcp] [area]
// It searches, reads a menu, prices an order and opens a checkout. It never places an order.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const url = process.argv[2] || 'http://localhost:3000/mcp', area = process.argv[3] || 'المعادي';
let bad = 0, n = 0;
const ok = (what, yes, saw) => { n++; if (!yes) { bad++; console.log('FAIL', what, saw === undefined ? '' : JSON.stringify(saw).slice(0, 400)); } else console.log('ok  ', what); };
const c = new Client({ name: 'check', version: '1' });
await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { 'user-agent': 'openai-mcp/1.0.0 (check)' } } }));
const { tools } = await c.listTools();
ok('five tools', tools.length === 5, tools.map(t => t.name));
ok('every tool has its safety labels, an output shape and no sign-in', tools.every(t => ['readOnlyHint', 'destructiveHint', 'openWorldHint'].every(k => typeof t.annotations?.[k] === 'boolean') && t.outputSchema && t._meta?.securitySchemes?.[0]?.type === 'noauth'));
const call = (name, args) => c.callTool({ name, arguments: args });           // the client checks the answer against the output shape
const text = r => r.content?.[0]?.text || '';

const found = (await call('search_restaurants', { area })).structuredContent;
ok(`restaurants for ${area}`, found.total > 0, found);
const r = found.restaurants.find(x => x.delivers_there && x.open_now) || found.restaurants[0];
const m = (await call('get_menu', { restaurant_id: r.restaurant_id, area })).structuredContent;
ok(`the menu of ${r.name}`, m.sections.length > 0, m);
const dishes = m.sections.flatMap(s => s.dishes);
const d = dishes.find(x => x.available && !x.choices?.some(g => g.required)) || dishes[0];
const items = [{ dish_id: d.dish_id, quantity: Math.min(50, Math.ceil(((r.delivery?.minimum_order || 0) + 1) / d.price)) }];
const p = (await call('price_order', { restaurant_id: r.restaurant_id, items, fulfilment: 'delivery', area })).structuredContent;
ok(`${items[0].quantity} × ${d.name} = ${p?.total} ${p?.currency}`, p?.total > 0 && p.below_minimum_by === null, p);
const s = await call('start_checkout', { restaurant_id: r.restaurant_id, items, fulfilment: 'delivery', area, language: 'ar' });
ok('a checkout link, nothing placed', /\/eat\/c\/[0-9a-f]{16,}/.test(s.structuredContent?.checkout_url || '') && s.structuredContent.placed === false, s);
ok('the card gets its receipt', s._meta?.card?.total === s.structuredContent?.total, s._meta);
const st = (await call('get_order_status', { checkout_url: s.structuredContent.checkout_url })).structuredContent;
ok('its status', st.status === 'checkout_not_opened', st);
const { contents } = await c.readResource({ uri: tools.find(t => t.name === 'start_checkout')._meta.ui.resourceUri });
ok('the card itself', contents[0].mimeType === 'text/html;profile=mcp-app' && contents[0].text.includes('ui/initialize'));

// refusals are written for the assistant: what is wrong, what to do
for (const [what, name, args, says] of [
  ['an unknown restaurant', 'get_menu', { restaurant_id: 'nowhere_at_all' }, /search_restaurants/],
  ['a dish that isn’t there', 'price_order', { restaurant_id: r.restaurant_id, items: [{ dish_id: 'ZZZ999', quantity: 1 }], fulfilment: 'delivery', area }, /get_menu/],
  ['an area it doesn’t reach', 'start_checkout', { restaurant_id: r.restaurant_id, items, fulfilment: 'delivery', area: 'Reykjavik' }, /does not deliver/],
  ['delivery with no area', 'start_checkout', { restaurant_id: r.restaurant_id, items, fulfilment: 'delivery' }, /area/],
  ['someone else’s link', 'get_order_status', { checkout_url: 'https://example.com/' }, /checkout_url/]
]) { const x = await call(name, args); ok(`refuses ${what}`, x.isError && says.test(text(x)), x); }
await c.close();
console.log(`${n - bad}/${n} passed`); process.exit(bad ? 1 : 0);
