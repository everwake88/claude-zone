import { NextResponse, type NextRequest } from 'next/server';
import { connect, mayConnect, why } from '@/lib/pos/connect';
import { foodicsToken } from '@/lib/pos/foodics';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Foodics sends the owner back here after they allow Everwake
export async function GET(req: NextRequest) {
  const { origin, searchParams } = req.nextUrl;
  let was: { state?: string; tenant?: string; slug?: string } = {};
  try { was = JSON.parse(req.cookies.get('pos_connect')?.value || '{}'); } catch { /* not ours */ }
  const back = (q: string) => {
    const res = NextResponse.redirect(new URL(was.slug ? `/r/${encodeURIComponent(was.slug)}/settings/pos?${q}` : `/?go=settings/pos&${q}`, origin));
    res.cookies.set('pos_connect', '', { path: '/api/pos/foodics', maxAge: 0 });
    return res;
  };
  const code = searchParams.get('code');
  if (!was.state || !was.tenant || was.state !== searchParams.get('state')) return back('error=expired');
  if (!code) return back('error=declined');
  if (!await mayConnect(was.tenant)) return back('error=role');
  try {
    await connect(was.tenant, 'foodics', { secret: await foodicsToken(code, `${origin}/api/pos/foodics/callback`), origin });
    return back('connected=foodics');
  } catch (e) { return back(`error=${encodeURIComponent(why(e).slice(0, 200))}`); }
}
