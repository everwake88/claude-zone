import { NextResponse, type NextRequest } from 'next/server';
import { connect, mayConnect, why } from '@/lib/pos/connect';
import { foodicsConfigured } from '@/lib/pos/foodics';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Foodics is offered once Everwake's own app there is set up (FOODICS_CLIENT_ID)
export const GET = () => NextResponse.json({ foodics: foodicsConfigured() });

// Odoo and Loyverse: the owner pastes a key made there. (Foodics signs in: ../foodics.)
export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({})) as { tenant?: string; provider?: string; url?: string; db?: string; login?: string; key?: string };
  if (!b.tenant || !(b.provider === 'odoo' || b.provider === 'loyverse')) return NextResponse.json({ error: 'Something is missing' }, { status: 400 });
  if (!await mayConnect(b.tenant)) return NextResponse.json({ error: 'Only owners and managers' }, { status: 403 });
  const key = String(b.key || '').trim().slice(0, 400);
  let config = {};
  if (b.provider === 'odoo') {
    let url: string;
    try { url = new URL(/^https?:\/\//i.test(String(b.url).trim()) ? String(b.url).trim() : `https://${String(b.url).trim()}`).origin; } catch { return NextResponse.json({ error: 'That is not a valid link' }, { status: 400 }); }
    if (!String(b.login || '').trim()) return NextResponse.json({ error: 'Write the e-mail you sign in to Odoo with' }, { status: 400 });
    config = { url, db: String(b.db || '').trim() || null, login: String(b.login).trim(), uid: null };
  }
  try { return NextResponse.json({ ok: true, ...await connect(b.tenant, b.provider, { config, secret: key, origin: req.nextUrl.origin }) }); }
  catch (e) { return NextResponse.json({ error: why(e) }, { status: 400 }); }
}
