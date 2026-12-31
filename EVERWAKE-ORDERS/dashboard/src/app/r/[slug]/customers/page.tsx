'use client';
import { Gift, MessageCircle, Search, Star } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Drawer, Field, Input, PageHeader, Select, Spinner, Textarea, useAction } from '@/components/ui';
import { PageGuide } from '@/components/guide';
import { useTenant } from '@/components/tenant';
import { dateTime, day, displayName, money, phoneLabel, statusLabel, timeAgo } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { sb } from '@/lib/supabase/client';
import type { Address, Customer, Order } from '@/lib/types';

type Sort = 'last_seen_at' | 'orders_count' | 'total_spent' | 'first_seen_at';
interface GiftRow { id: number; code: string; source: string; usable_from: string; expires_at: string; redeemed_at: string | null;
                    offers: { title_ar: string; title_en: string | null } | null; orders: { order_no: string } | null }
interface RatingRow { id: number; stars: number; comment: string | null; created_at: string; orders: { order_no: string } | null }
const GIFT_SOURCE: Record<string, string> = { welcome: 'Welcome gift', friend: 'From a friend', referral: 'For bringing a friend', birthday: 'Birthday', winback: 'We miss you', manual: 'Given by hand' };

export default function CustomersPage() {
  const { tenant, base, shop } = useTenant();
  const [list, setList] = useState<Customer[] | null>(null);
  // a link from the search (…/customers?q=…) starts with that search
  const [q, setQ] = useState('');
  useEffect(() => { const v = new URLSearchParams(window.location.search).get('q'); if (v) setQ(v); }, []);
  const [sort, setSort] = useState<Sort>('last_seen_at');
  const [open, setOpen] = useState<Customer | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [convId, setConvId] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState('');
  const [birthday, setBirthday] = useState('');
  const [email, setEmail] = useState('');
  const [gifts, setGifts] = useState<GiftRow[]>([]);
  const [ratings, setRatings] = useState<RatingRow[]>([]);
  const { busy, run } = useAction();
  const t = useT();

  const load = useCallback(async () => {
    let query = sb().from('customers').select('*').eq('tenant_id', tenant.id).order(sort, { ascending: false }).limit(300);
    const s = q.trim().replace(/[,()*%\\]/g, ' ').trim();   // keep the search out of the filter syntax
    if (s) query = query.or(`full_name.ilike.%${s}%,display_name.ilike.%${s}%,phone.ilike.%${s.replace(/\D/g, '') || s}%,wa_id.ilike.%${s.replace(/\D/g, '') || s}%`);
    const { data } = await query;
    setList((data || []) as Customer[]);
  }, [tenant.id, q, sort]);
  useEffect(() => { const h = setTimeout(load, 250); return () => clearTimeout(h); }, [load]);

  const show = async (c: Customer) => {
    setOpen(c); setNotes(c.staff_notes || ''); setTags((c.tags || []).join('، '));
    setBirthday(c.birthday || ''); setEmail(c.email || ''); setGifts([]); setRatings([]);
    const [o, a, cv, g, f] = await Promise.all([
      sb().from('orders').select('*').eq('customer_id', c.id).neq('status', 'draft').order('placed_at', { ascending: false }).limit(20),
      sb().from('customer_addresses').select('*').eq('customer_id', c.id).order('last_used_at', { ascending: false }),
      sb().from('conversations').select('id').eq('tenant_id', tenant.id).eq('wa_id', c.wa_id).maybeSingle(),
      sb().from('rewards').select('id, code, source, usable_from, expires_at, redeemed_at, offers(title_ar, title_en), orders!rewards_redeemed_order_id_fkey(order_no)')
        .eq('customer_id', c.id).order('created_at', { ascending: false }).limit(20),
      sb().from('feedback').select('id, stars, comment, created_at, orders(order_no)').eq('customer_id', c.id).order('created_at', { ascending: false }).limit(10)
    ]);
    setOrders((o.data || []) as Order[]); setAddresses((a.data || []) as Address[]); setConvId((cv.data as { id: number } | null)?.id || null);
    setGifts((g.data || []) as unknown as GiftRow[]); setRatings((f.data || []) as unknown as RatingRow[]);
  };

  const save = () => run(async () => {
    if (!open) return;
    const mail = email.trim();
    if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) throw new Error(t('The email does not look right.'));
    const { error } = await sb().from('customers').update({ staff_notes: notes || null, tags: tags.split(/[,،]/).map(s => s.trim()).filter(Boolean),
                                                            birthday: birthday || null, email: mail || null }).eq('id', open.id);
    if (error) throw new Error(error.message);
    await load();
  }, t('Saved'));
  const forget = (a: Address) => run(async () => {
    const { error } = await sb().from('customer_addresses').delete().eq('id', a.id);
    if (error) throw new Error(error.message);
    setAddresses(x => x.filter(y => y.id !== a.id));
  }, t('Address removed'));
  // staff can stop the offers for a guest who asks (only the guest can turn them on)
  const stopOffers = () => run(async () => {
    if (!open) return;
    const { error } = await sb().from('customers').update({ marketing_opt_in: false }).eq('id', open.id);
    if (error) throw new Error(error.message);
    setOpen({ ...open, marketing_opt_in: false }); await load();
  }, t('No more offers to this guest'));
  const giftState = (g: GiftRow) => {
    if (g.redeemed_at) return { tone: 'positive' as const, text: g.orders?.order_no ? t('Used on {no}', { no: g.orders.order_no }) : t('Used') };
    if (new Date(g.expires_at) < new Date()) return { tone: 'neutral' as const, text: t('Ran out {date}', { date: day(g.expires_at, tenant.timezone) }) };
    if (new Date(g.usable_from) > new Date()) return { tone: 'caution' as const, text: t('Works from {date}', { date: day(g.usable_from, tenant.timezone) }) };
    return { tone: 'gold' as const, text: t('Until {date}', { date: day(g.expires_at, tenant.timezone) }) };
  };

  return (
    <div>
      <PageHeader title={t('Customers')} subtitle={t("Everyone who wrote to you on WhatsApp. The agent remembers each one's last order and addresses — by their number, or by the private id WhatsApp sometimes shows instead.")} />
      <PageGuide id="customers" steps={[
          t('Everyone who wrote to you, with their orders and the addresses they used.'),
          t('Open a customer to add a note for your team or a tag, or to block someone (the agent stops answering them).')
        ]} />
      <div className="mb-3 flex flex-wrap gap-3">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input className="ps-9" placeholder={t('Name or number')} value={q} onChange={e => setQ(e.target.value)} />
        </div>
        <Select value={sort} onChange={e => setSort(e.target.value as Sort)} className="w-52">
          <option value="last_seen_at">{t('Most recent')}</option><option value="orders_count">{t('Most orders')}</option>
          <option value="total_spent">{t('Most spent')}</option><option value="first_seen_at">{t('Newest customers')}</option>
        </Select>
      </div>
      {!list ? <Spinner /> : (
        <div className="overflow-x-auto rounded-xl border border-hairline bg-white">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-paper text-start text-xs text-muted"><tr>
              <th className="px-3 py-2">{t('Customer')}</th><th className="px-3 py-2">{t('Orders')}</th><th className="px-3 py-2">{t('Spent')}</th><th className="px-3 py-2">{t('Last order')}</th><th className="px-3 py-2">{t('Last message')}</th></tr></thead>
            <tbody className="divide-y divide-hairline">
              {list.map(c => (
                <tr key={c.id} className="cursor-pointer hover:bg-paper/60" onClick={() => show(c)}>
                  <td className="px-3 py-2"><p className="font-medium" dir="auto">{displayName(c)} {c.is_blocked && <Badge tone="critical">{t('blocked')}</Badge>}</p>
                    <p className="text-xs text-muted">{phoneLabel(c.wa_id, c.phone, c.phone_hidden)}</p></td>
                  <td className="px-3 py-2">{c.orders_count}</td>
                  <td className="px-3 py-2">{money(c.total_spent, tenant.currency_symbol)}</td>
                  <td className="px-3 py-2 text-muted">{c.last_order_at ? timeAgo(c.last_order_at) : '—'}</td>
                  <td className="px-3 py-2 text-muted">{timeAgo(c.last_seen_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.length === 0 && <p className="p-6 text-center text-sm text-muted">{t('No customers found.')}</p>}
        </div>
      )}

      <Drawer open={!!open} onClose={() => setOpen(null)} title={<span dir="auto">{displayName(open)}</span>}
        footer={<>{shop ? open?.phone && <a href={`https://wa.me/${open.phone}`} target="_blank" rel="noreferrer"><Button variant="outline"><MessageCircle className="size-4" /> {t('Open the chat')}</Button></a>
          : convId && <Link href={`${base}/inbox?c=${convId}`}><Button variant="outline"><MessageCircle className="size-4" /> {t('Open the chat')}</Button></Link>}
          <Button variant="gold" busy={busy} onClick={save}>{t('Save')}</Button></>}>
        {open && (
          <div className="space-y-5 text-sm">
            <div className="grid grid-cols-3 gap-2">
              {[['Orders', String(open.orders_count)], ['Spent', money(open.total_spent, tenant.currency_symbol)], ['Since', day(open.first_seen_at, tenant.timezone)]].map(([k, v]) => (
                <div key={k} className="rounded-lg bg-paper p-3"><p className="label-caps">{t(k)}</p><p className="mt-0.5 font-semibold">{v}</p></div>))}
            </div>
            <p className="text-muted">{phoneLabel(open.wa_id, open.phone, open.phone_hidden)}{open.alt_phone ? ` · ${open.alt_phone}` : ''}{open.language && !shop ? ' · ' + (open.language === 'en' ? t('writes in English') : t('writes in Arabic')) : ''}</p>
            {open.food_prefs && <p dir="auto">{t('Avoids: {prefs}', { prefs: open.food_prefs })}</p>}
            <section className="space-y-3">
              <p className="label-caps">{t('Gifts and offers')}</p>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-paper p-3">
                <span className="flex items-center gap-2">
                  {open.marketing_opt_out ? <Badge tone="critical">{t('Said STOP')}</Badge>
                    : open.marketing_opt_in ? <Badge tone="positive">{t('Gets offers on WhatsApp')}</Badge>
                    : <Badge tone="neutral">{t('Did not ask for offers')}</Badge>}
                </span>
                {open.marketing_opt_in && !open.marketing_opt_out && <button className="text-xs text-critical" onClick={stopOffers} disabled={busy}>{t('Stop offers')}</button>}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('Birthday')}><Input type="date" dir="ltr" value={birthday} onChange={e => setBirthday(e.target.value)} /></Field>
                <Field label={t('Email')}><Input type="email" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} /></Field>
              </div>
              {gifts.length > 0 && (
                <ul className="space-y-1.5">
                  {gifts.map(g => {
                    const st = giftState(g);
                    return (
                      <li key={g.id} className="flex items-center gap-2.5 rounded-lg bg-paper p-2">
                        <Gift className="size-4 shrink-0 text-gold-ink" aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate" dir="auto">{g.offers ? ((tenant.default_language === 'en' && g.offers.title_en) || g.offers.title_ar) : '—'}</span>
                          <span className="block text-xs text-muted"><bdi dir="ltr" className="font-mono">{g.code}</bdi> · {t(GIFT_SOURCE[g.source] || g.source)}</span>
                        </span>
                        <Badge tone={st.tone}>{st.text}</Badge>
                      </li>
                    );
                  })}
                </ul>
              )}
              {ratings.length > 0 && (
                <ul className="space-y-1.5">
                  {ratings.map(r => (
                    <li key={r.id} className="rounded-lg bg-paper p-2">
                      <span className="flex items-center gap-2 text-xs text-muted">
                        <span className="flex items-center gap-0.5 font-semibold text-ink" dir="ltr">{r.stars}<Star className="size-3.5 fill-[#F2B01E] text-[#A86B00]" aria-hidden /></span>
                        {r.orders?.order_no && <span>{r.orders.order_no}</span>} · {day(r.created_at, tenant.timezone)}
                      </span>
                      {r.comment && <p className="mt-1" dir="auto">{r.comment}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <Field label={t('Notes for your team')}><Textarea value={notes} onChange={e => setNotes(e.target.value)} /></Field>
            <Field label={t('Tags')} hint={t('Comma separated, e.g. VIP, corporate.')}><Input value={tags} onChange={e => setTags(e.target.value)} /></Field>
            <section>
              <p className="label-caps mb-2">{t('Saved addresses')}</p>
              {addresses.length === 0 ? <p className="text-muted">{t('None yet — saved with each delivery order.')}</p> : addresses.map(a => (
                <div key={a.id} className="mb-1.5 flex items-start justify-between gap-2 rounded-lg bg-paper p-2">
                  <span dir="auto">{a.address_text} <span className="text-xs text-muted">· {t('used {n}×', { n: a.use_count })}</span></span>
                  <button className="text-xs text-critical" onClick={() => forget(a)}>{t('Remove')}</button>
                </div>
              ))}
            </section>
            <section>
              <p className="label-caps mb-2">{t('Orders')}</p>
              {orders.length === 0 ? <p className="text-muted">{t('No orders yet.')}</p> : (
                <ul className="divide-y divide-hairline">{orders.map(o => (
                  <li key={o.id} className="flex justify-between py-1.5"><span><strong>{o.order_no}</strong> · {dateTime(o.placed_at, tenant.timezone)} · {statusLabel(o.status)}</span><span>{money(o.total, tenant.currency_symbol)}</span></li>))}</ul>
              )}
            </section>
          </div>
        )}
      </Drawer>
    </div>
  );
}
