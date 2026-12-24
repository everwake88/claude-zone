import { siteUrl } from '@/lib/network';

export const dynamic = 'force-dynamic';

// The restaurants' pages are open to search engines and AI assistants; the
// dashboard, orders and payments are nobody else's.
export function GET(req: Request) {
  const site = siteUrl(new URL(req.url).origin);
  return new Response(`User-agent: *\nAllow: /eat\nAllow: /legal\nAllow: /llms.txt\nDisallow: /eat/c/\nDisallow: /\n\nSitemap: ${site}/sitemap.xml\n`, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
