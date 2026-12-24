import { networkSearch, siteUrl } from '@/lib/network';

export const dynamic = 'force-dynamic';

// the directory and every listed restaurant
export async function GET(req: Request) {
  const site = siteUrl(new URL(req.url).origin);
  const slugs: string[] = [];
  for (let offset = 0; offset < 5000; offset += 60) {
    const { restaurants } = await networkSearch({ limit: 60, offset });
    slugs.push(...restaurants.map(r => r.slug));
    if (restaurants.length < 60) break;
  }
  const url = (p: string) => `<url><loc>${site}${p}</loc><xhtml:link rel="alternate" hreflang="ar" href="${site}${p}"/><xhtml:link rel="alternate" hreflang="en" href="${site}${p}?lang=en"/></url>`;
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${['/eat', ...slugs.map(s => `/eat/${s}`)].map(url).join('\n')}\n</urlset>\n`,
    { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}
