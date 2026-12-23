import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, verify } from './lib/session';

// Every page staff use needs a sign-in. Pages opened by a link (an offer, a trip, a supplier's request, an invoice,
// a landing page, the website chat) and the calls from n8n, Paymob and the website widget carry their own secret.
const PUBLIC = /^\/(?:q|t|c|sp|i|p|u|chat)\//;
export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  // a page opened by its link: no sign-in, and its language comes with the link (?lang= when they switch it)
  if (PUBLIC.test(path)) { const h = new Headers(req.headers); h.set('x-public', path); h.set('x-lang', req.nextUrl.searchParams.get('lang') ?? ''); return NextResponse.next({ request: { headers: h } }); }
  const session = await verify(req.cookies.get(COOKIE)?.value);
  if (!session) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = path === '/' ? '' : `?next=${encodeURIComponent(path + req.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }
  // signed in with a one-time password: choosing their own comes before every other page
  if (session.mc && path !== '/set-password') {
    const url = req.nextUrl.clone(); url.pathname = '/set-password'; url.search = '';
    return NextResponse.redirect(url);
  }
  const headers = new Headers(req.headers); headers.delete('x-public');
  headers.set('x-pathname', path + req.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}
export const config = { matcher: ['/((?!login|forgot|_next|favicon|icon|demo/|widget\\.js|api/(?:engine|cron|chat|pay|img|files|health)|.*\\.(?:svg|png|jpg|webp|ico|woff2?)$).*)'] };
