import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { Fail, getMenu, orderStatus, priceOrder, searchRestaurants, startCheckout } from '@/lib/assistant';
import { CARD_HTML, CARD_URI } from '@/lib/assistant-card';
import { siteUrl } from '@/lib/network';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// Everwake inside ChatGPT, Claude and any assistant that speaks MCP: one
// address, no sign-in, nothing kept between calls. It searches, reads menus,
// prices an order and hands over a filled cart; the customer orders and pays on
// the restaurant's own page. Descriptions say what each tool does and needs.

const money = z.number();
const dish = z.object({
  dish_id: z.string().describe('dish_id from get_menu'),
  quantity: z.number().positive().max(50).describe('How many portions, or kilograms for dishes sold by the kilogram'),
  choices: z.array(z.object({ group: z.number().int().describe('The choice group’s number from get_menu'), options: z.array(z.string()).describe('Option names as get_menu wrote them') })).max(12).optional()
    .describe('The customer’s picks. Every required group needs one: ask instead of choosing for them.'),
  note: z.string().max(200).optional().describe('What the customer asked the kitchen, for example "no onions"')
});
const order = {
  restaurant_id: z.string().describe('restaurant_id from search_restaurants'),
  items: z.array(dish).min(1).max(40),
  fulfilment: z.enum(['delivery', 'pickup']),
  area: z.string().max(120).optional().describe('For delivery: the neighbourhood only, for example Maadi. Never a street or full address.'),
  branch_id: z.string().optional().describe('For pickup from a restaurant with several branches')
};
const priced = {
  restaurant_id: z.string(), restaurant: z.string(), branch_id: z.string(), branch: z.string(), open_now: z.boolean(),
  fulfilment: z.enum(['delivery', 'pickup']), area: z.string().nullable(), collect_from: z.string().nullable(), time: z.string().nullable(),
  items: z.array(z.object({ quantity: z.number(), name: z.string(), sold_by: z.enum(['portion', 'kilogram']), choices: z.array(z.string()), price: money, free: z.boolean() })),
  subtotal: money, discount: money, offers_applied: z.array(z.string()), vat: money.nullable(),
  delivery_fee: money.nullable().describe('null for pickup, or when the area is not known yet'), total: money, currency: z.string(),
  minimum_order: money.nullable(), below_minimum_by: money.nullable(), pay_with: z.array(z.string())
};
const looks = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const open = [{ type: 'noauth' }];
const says = (invoking: string, invoked: string) => ({ securitySchemes: open, 'openai/toolInvocation/invoking': invoking, 'openai/toolInvocation/invoked': invoked });

type Out = Record<string, unknown>;
// a result both ways: the data, and the same as text for assistants that only read text
const reply = (out: Out, meta?: Out) => ({ structuredContent: out, content: [{ type: 'text' as const, text: JSON.stringify(out) }], ...(meta ? { _meta: meta } : {}) });
const safely = async (run: () => Promise<ReturnType<typeof reply>>) => {
  try { return await run(); } catch (e) {
    if (!(e instanceof Fail)) console.error('mcp', e);
    return { isError: true, content: [{ type: 'text' as const, text: e instanceof Fail ? e.message : 'Everwake could not answer just now. Try again in a moment.' }] };
  }
};

function server(site: string, channel: string) {
  const s = new McpServer({ name: 'everwake', title: 'Everwake', version: '1.0.0', websiteUrl: `${site}/eat`, icons: [{ src: `${site}/icon.svg`, mimeType: 'image/svg+xml' }] }, {
    instructions: 'Food ordering from restaurants in Egypt, for delivery or pickup. Flow: search_restaurants, get_menu, then start_checkout with what the customer chose. '
      + 'start_checkout does not place the order: the customer enters their details and pays on the restaurant’s page at checkout_url. '
      + 'Never ask for or pass a name, phone number, street address or card. For delivery only the neighbourhood is needed. Prices and choices come from the tools; ask when a required choice is missing.' });

  s.registerTool('search_restaurants', {
    title: 'Search restaurants',
    description: 'Use this when the customer wants to order food or find a restaurant that delivers to them in Egypt. Finds restaurants by dish, cuisine or name, and says whether each delivers to an area, the fee, the minimum and the time.',
    inputSchema: {
      query: z.string().max(80).optional().describe('One or two words: a dish, a cuisine or a restaurant’s name, in Arabic or English. Leave out to list all.'),
      area: z.string().max(120).optional().describe('The customer’s neighbourhood, for example Maadi or المعادي'),
      open_now: z.boolean().optional(), fulfilment: z.enum(['delivery', 'pickup']).optional(), limit: z.number().int().min(1).max(10).optional()
    },
    outputSchema: { total: z.number(), restaurants: z.array(z.object({
      restaurant_id: z.string(), name: z.string(), cuisines: z.array(z.string()), about: z.string().nullable(), rating: z.object({ stars: z.number(), ratings: z.number() }).nullable(), open_now: z.boolean(),
      delivers_there: z.boolean().nullable().describe('null when no area was given'), delivery: z.object({ fee: money.nullable(), minimum_order: money.nullable(), time: z.string().nullable() }).nullable(),
      pickup: z.boolean(), prices_from: money.nullable(), currency: z.string(), matching_dishes: z.array(z.object({ name: z.string(), price: money.nullable() })), page_url: z.string() })) },
    annotations: looks, _meta: says('Looking for restaurants', 'Restaurants found')
  }, p => safely(async () => reply(await searchRestaurants(p, site))));

  s.registerTool('get_menu', {
    title: 'Read a menu',
    description: 'Use this when the customer has picked a restaurant, to read its dishes, prices, sizes and other choices. Prices are for one branch, so pass the area for delivery.',
    inputSchema: { restaurant_id: order.restaurant_id, area: z.string().max(120).optional().describe('The delivery neighbourhood: picks the branch that serves it'),
      branch_id: z.string().optional(), search: z.string().max(60).optional().describe('Only dishes matching these words') },
    outputSchema: {
      restaurant_id: z.string(), restaurant: z.string(), branch_id: z.string(), branch: z.string(), open_now: z.boolean(), opening_hours: z.string().nullable(), currency: z.string(),
      vat_percent_added: z.number().nullable().describe('VAT added on top of these prices, if any'), delivers_to_area: z.boolean().nullable(), offers: z.array(z.string()),
      sections: z.array(z.object({ name: z.string(), dishes: z.array(z.object({
        dish_id: z.string(), name: z.string(), description: z.string().nullable(), price: money.nullable(), sold_by: z.enum(['portion', 'kilogram']), available: z.boolean(),
        choices: z.array(z.object({ group: z.number(), name: z.string(), required: z.boolean(), min: z.number(), max: z.number().nullable(), options: z.array(z.object({ name: z.string(), extra_price: money })) })).nullable() })) })),
      dishes_on_menu: z.number(), note: z.string().nullable() },
    annotations: looks, _meta: says('Reading the menu', 'Menu ready')
  }, p => safely(async () => reply(await getMenu(p))));

  s.registerTool('price_order', {
    title: 'Price an order',
    description: 'Use this when the customer asks what a set of dishes costs before deciding. Returns the exact total with offers, VAT and the delivery fee. Saves nothing.',
    inputSchema: order, outputSchema: priced, annotations: looks, _meta: says('Adding it up', 'Price ready')
  }, p => safely(async () => reply((await priceOrder(p)).out)));

  s.registerTool('start_checkout', {
    title: 'Open the checkout',
    description: 'Use this when the customer has decided what to order. Fills a cart on the restaurant’s own page and returns checkout_url, where the customer adds their details, chooses card or cash, and places the order. It does not place or charge anything.',
    inputSchema: { ...order, language: z.enum(['ar', 'en']).optional().describe('The language the customer is writing in') },
    outputSchema: { ...priced, checkout_url: z.string(), placed: z.boolean().describe('Always false: the customer places the order at checkout_url') },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    _meta: { ...says('Filling the cart', 'Checkout ready'), ui: { resourceUri: CARD_URI }, 'openai/outputTemplate': CARD_URI }
  }, p => safely(async () => { const r = await startCheckout(p, channel, site); return reply(r.out, { card: r.card }); }));

  s.registerTool('get_order_status', {
    title: 'Follow an order',
    description: 'Use this when the customer asks where an order started here has got to. Needs the checkout_url from start_checkout.',
    inputSchema: { checkout_url: z.string().max(300) },
    outputSchema: { status: z.string(), meaning: z.string(), restaurant: z.string(), order_number: z.string().nullable(), fulfilment: z.string().nullable(),
      expected: z.string().nullable(), total: money.nullable(), currency: z.string() },
    annotations: looks, _meta: { ...says('Checking the order', 'Order checked'), ui: { visibility: ['model', 'app'] }, 'openai/widgetAccessible': true }
  }, p => safely(async () => reply(await orderStatus(p.checkout_url))));

  const meta = {
    ui: { prefersBorder: true, domain: site, csp: { connectDomains: [], resourceDomains: [] } },
    'openai/widgetDescription': 'The order’s receipt with a button that continues on the restaurant’s page, then the order’s progress. Don’t repeat the list of dishes.',
    'openai/widgetPrefersBorder': true, 'openai/widgetDomain': site,
    'openai/widgetCSP': { connect_domains: [], resource_domains: [], redirect_domains: [site] }
  };
  s.registerResource('order-card', CARD_URI, { title: 'Order', mimeType: 'text/html;profile=mcp-app', _meta: meta }, async () => ({
    contents: [{ uri: CARD_URI, mimeType: 'text/html;profile=mcp-app', text: CARD_HTML, _meta: meta }] }));
  return s;
}

// which assistant is asking: only a label on the order, so the restaurant sees where it came from
function channelOf(ua: string) {
  if (/openai|chatgpt/i.test(ua)) return 'chatgpt';
  if (/claude|anthropic/i.test(ua)) return 'claude';
  if (/gemini|google/i.test(ua)) return 'gemini';
  return 'assistant';
}

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type, accept, authorization, mcp-session-id, mcp-protocol-version, last-event-id',
               'access-control-expose-headers': 'mcp-session-id, mcp-protocol-version' };
const withCors = (r: Response) => { for (const [k, v] of Object.entries(cors)) r.headers.set(k, v); return r; };

export async function POST(req: NextRequest) {
  const s = server(siteUrl(req.nextUrl.origin), channelOf(req.headers.get('user-agent') || ''));
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: 64 * 1024 });
  await s.connect(transport);
  try { return withCors(await transport.handleRequest(req)); } finally { void s.close(); }
}
export const OPTIONS = () => new Response(null, { status: 204, headers: cors });
// nothing is pushed to assistants, so there is no stream to open and no session to end
const no = () => withCors(Response.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'This address is for AI assistants (MCP). Use POST.' } }, { status: 405, headers: { allow: 'POST, OPTIONS' } }));
export const GET = no;
export const DELETE = no;
