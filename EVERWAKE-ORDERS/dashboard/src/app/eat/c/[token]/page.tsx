import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { adminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

// A cart an assistant put together (020): it opens on the restaurant's page,
// ready for the address and the payment. Once ordered, the same link shows
// the order, but only on the phone that ordered it.
export default async function AssistantCart({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { token } = await params;
  const lang = (await searchParams).lang === 'en' ? '&lang=en' : '';
  if (!/^[0-9a-f]{16,64}$/.test(token)) redirect('/eat');
  const { data } = await adminClient().rpc('web_cart_open', { p_token: token });
  const c = data as { ok: boolean; slug?: string; branch?: string; checkout_token?: string | null } | null;
  if (!c?.ok) redirect(c?.slug ? `/eat/${c.slug}?old=1${lang}` : '/eat');
  if (c.checkout_token) {
    const mine = (await cookies()).get(`eat_c_${token.slice(0, 12)}`)?.value;
    redirect(mine === c.checkout_token ? `/q/t/${c.checkout_token}` : `/eat/${c.slug}`);
  }
  redirect(`/eat/${c.slug}?branch=${encodeURIComponent(c.branch || '')}&cart=${token}${lang}`);
}
