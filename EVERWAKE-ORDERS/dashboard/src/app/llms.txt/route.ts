import { cuisineList } from '@/lib/cuisines';
import { networkSearch, siteUrl } from '@/lib/network';

export const dynamic = 'force-dynamic';

// The same directory as plain text, for AI assistants that read a site this way
export async function GET(req: Request) {
  const site = siteUrl(new URL(req.url).origin);
  const { restaurants } = await networkSearch({ where: 'assistants', limit: 60 });
  const lines = restaurants.map(r => `- [${r.name_en || r.name_ar}](${site}/eat/${r.slug}): ${[cuisineList(r.cuisines, 'en'), r.about_en || r.about_ar, [r.delivery && 'delivery', r.pickup && 'pickup'].filter(Boolean).join(' and ')].filter(Boolean).join('. ')}`.replace(/\s+/g, ' '));
  return new Response(`# Everwake

> Restaurants people order from directly: live menus and prices, delivery fees by area, delivery or pickup, card or cash.

- Each restaurant's page has its full menu with prices as schema.org JSON-LD.
- Assistants that support MCP can search restaurants, read menus, price an order and prepare a cart at ${site}/mcp (streamable HTTP, no sign-in). The person always confirms and pays on the restaurant's page.

## Restaurants

${lines.join('\n') || '- None are open to assistants yet.'}
`, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}
