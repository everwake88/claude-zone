import { NextResponse } from 'next/server';
import { factsFromGet, factsFromPost, getReader, postReader } from '@/lib/paymob';
import { settle } from '@/lib/settle';
import { pingOutbox, platform } from '@/lib/engine';
export const dynamic = 'force-dynamic';
/** Paymob's own notice for every card payment */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as { type?: string; obj?: Record<string, unknown> } | null;
  if (!b?.obj || b.type !== 'TRANSACTION') return NextResponse.json({ ok: true, ignored: true });   // saved cards and the like
  const r = await settle(factsFromPost(b.obj), postReader(b.obj), new URL(req.url).searchParams.get('hmac'));
  if (!r.signed) return NextResponse.json({ ok: false }, { status: 401 }); if (r.paid) await pingOutbox(); return NextResponse.json({ ok: true });
}
/** the customer coming back from the payment page: the same signed facts, then their trip page */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams; const r = await settle(factsFromGet(q), getReader(q), q.get('hmac')); if (r.paid) await pingOutbox();
  const base = (await platform())?.dashboard_url.replace(/\/+$/, '') || new URL(req.url).origin;
  if (!r.token) return new NextResponse('This link is not valid. If you paid, the agency has your payment: call them. / هذا الرابط غير صالح. إذا كنت قد دفعت فالدفعة وصلت للشركة، اتصل بها.', { status: 400, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  return NextResponse.redirect(`${base}/t/${r.token}?paid=${r.paid ? 1 : 0}#money`, 303);
}
