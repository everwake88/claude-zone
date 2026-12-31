'use client';
import { Check, Copy, Download, ExternalLink, ImagePlus, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PageGuide } from '@/components/guide';
import { brandVars } from '@/components/qr/brand';
import { Choice, SaveBar, Tick } from '@/components/settings/controls';
import { useTenantRow } from '@/components/settings/useTenantRow';
import { Button, Card, Field, Spinner, Switch, Textarea, useAction, useToast } from '@/components/ui';
import { useTenant } from '@/components/tenant';
import { CUISINES, cuisineList, cuisineName } from '@/lib/cuisines';
import { cx } from '@/lib/format';
import { cairo } from '@/lib/fonts';
import { useLang, useT } from '@/lib/i18n';
import { loadImage } from '@/lib/menu-art';
import { drawCard, qrCanvas, toPng } from '@/lib/qr-card';
import { sb } from '@/lib/supabase/client';
import type { Brand, Branch, NetworkSettings } from '@/lib/types';

const MOST = 4;       // kinds of food: the directory has room for about this many

interface Facts { dishes: number; branches: Branch[]; zones: number; paymob: boolean; whatsapp: boolean; photo: string | null }

// Ordering for people who are not in the branch and not in a chat: the
// restaurant's own page, the Everwake directory, and AI assistants. One set of
// answers behind all three, kept in settings.network; one Save.
export default function OnlineOrdering() {
  const { tenant, brand, base, can, shop } = useTenant();
  const { row, save, busy } = useTenantRow();
  const { t, lang } = useLang();
  const toast = useToast();
  const { busy: uploading, run } = useAction();
  const pick = useRef<HTMLInputElement>(null);
  const [n, setN] = useState<NetworkSettings | null>(null);
  const [saved, setSaved] = useState('');
  const [facts, setFacts] = useState<Facts | null>(null);
  const [tried, setTried] = useState(false);
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(process.env.NEXT_PUBLIC_SITE_URL || window.location.origin), []);

  useEffect(() => {
    if (!row) return;
    let gone = false;
    sb().rpc('network_settings', { p_settings: row.settings }).then(({ data }) => {
      if (gone || !data) return;
      setN(data as NetworkSettings); setSaved(JSON.stringify(data));
    });
    return () => { gone = true; };
  }, [row]);
  useEffect(() => {
    const id = tenant.id;
    Promise.all([
      sb().from('menu_items').select('id', { count: 'exact', head: true }).eq('tenant_id', id).eq('is_active', true).eq('orderable', true).not('price', 'is', null),
      sb().from('branches').select('*').eq('tenant_id', id).eq('is_active', true).order('sort'),
      sb().from('delivery_zones').select('id', { count: 'exact', head: true }).eq('tenant_id', id).eq('is_active', true),
      sb().rpc('payment_account_view', { p_tenant: id }),
      sb().from('whatsapp_channels').select('id', { count: 'exact', head: true }).eq('tenant_id', id).eq('is_active', true),
      sb().from('item_media').select('url').eq('tenant_id', id).not('url', 'is', null).order('is_primary', { ascending: false }).limit(1)
    ]).then(([m, b, z, p, w, i]) => setFacts({
      dishes: m.count || 0, branches: (b.data || []) as Branch[], zones: z.count || 0, paymob: !!(p.data as { connected?: boolean } | null)?.connected,
      whatsapp: (w.count || 0) > 0, photo: (i.data as { url: string }[] | null)?.[0]?.url || null }));
  }, [tenant.id]);

  if (!row || !n || !facts) return <Spinner />;
  const ro = !can.edit;
  const was = JSON.parse(saved) as NetworkSettings;
  const dirty = JSON.stringify(n) !== saved;
  const set = (v: Partial<NetworkSettings>) => setN({ ...n, ...v });
  const link = `${origin}/eat/${tenant.slug}`;
  const pickupBranches = facts.branches.filter(b => b.pickup_enabled).length;

  // what a customer would run into, with the page that fixes it
  const missing: { text: string; href: string; go: string }[] = [
    tenant.status !== 'live' && { text: t('Your restaurant is not live yet, so nobody can open the page.'), href: base, go: t('Open the go-live list') },
    !facts.dishes && { text: t('Your menu has no dish with a price.'), href: shop ? `${base}/products` : `${base}/menu`, go: t('Go to the menu') },
    n.delivery && !facts.zones && { text: t('Delivery is on, but you have no delivery zones: no address can be served.'), href: `${base}/zones`, go: t('Add a zone') },
    n.pickup && !pickupBranches && { text: t('Pickup is on, but no branch accepts it.'), href: `${base}/branches`, go: t('Go to Branches') },
    n.card && !facts.paymob && { text: t('Card is on, but Paymob is not connected: customers are not offered it.'), href: `${base}/settings/payments`, go: t('Connect Paymob') },
    n.cash && n.cash_confirm === 'whatsapp' && !facts.whatsapp && { text: t('Cash orders are confirmed on WhatsApp, and your number is not connected.'), href: `${base}/settings/whatsapp`, go: t('Connect WhatsApp') }
  ].filter(Boolean) as { text: string; href: string; go: string }[];

  // what stops a save
  const problems = [
    n.on && !n.delivery && !n.pickup && t('Keep delivery or pickup on, so customers can get their food.'),
    n.on && !n.card && !n.cash && t('Keep at least one way to pay.')
  ].filter(Boolean) as string[];

  const store = () => {
    setTried(true);
    if (problems.length) return;
    const clean = { ...n, about_ar: n.about_ar.trim(), about_en: n.about_en.trim() };
    void save({ settings: { ...row.settings, network: clean } }, clean.on && !was.on ? t('Your ordering page is open') : t('Saved')).then(ok => { if (ok) setTried(false); });
  };
  const copy = () => navigator.clipboard.writeText(link).then(() => toast(t('Copied')), () => null);
  const cover = (f: File) => run(async () => {
    const blob = await smaller(f);
    const path = `${tenant.id}/brand/cover-${crypto.randomUUID()}.jpg`;
    const up = await sb().storage.from('media').upload(path, blob, { contentType: blob.type || f.type });
    if (up.error) throw new Error(up.error.message);
    setN(x => x && ({ ...x, cover_url: sb().storage.from('media').getPublicUrl(path).data.publicUrl }));
  });
  const kinds = [...CUISINES.map(c => c[0]), ...n.cuisines.filter(c => !CUISINES.some(x => x[0] === c))];
  const toggleKind = (c: string) => set({ cuisines: n.cuisines.includes(c) ? n.cuisines.filter(x => x !== c) : [...n.cuisines, c] });

  return (
    <div className="space-y-4 pb-24">
      <PageGuide id="online" steps={[
        t('Switch on “Your ordering page”, choose how customers get their food and pay, and press Save.'),
        t('Copy the link and put it where people look for you: your Instagram bio, your Facebook page, and “Order online” on Google Maps.'),
        t('Orders land on the same Orders board and kitchen screen as WhatsApp and QR orders, with your prices, zones and offers.')
      ]} />

      {n.on && missing.length > 0 && (
        <section aria-label={t('To fix before customers order')} className="rounded-xl border border-caution/30 bg-caution-wash px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink"><TriangleAlert className="size-4 text-caution" aria-hidden /> {t('To fix before customers order')}</h2>
          <ul className="mt-2 space-y-1.5 text-sm">
            {missing.map(m => (
              <li key={m.text}>{m.text} <Link href={m.href} className="whitespace-nowrap font-medium text-gold-ink underline underline-offset-2">{m.go}</Link></li>
            ))}
          </ul>
        </section>
      )}

      {/* 1 · where */}
      <Card title={t('Where customers can order')}>
        <div className="-my-5 divide-y divide-hairline/70">
          <Place title={t('Your ordering page')} on={n.on} ro={ro} onChange={v => set({ on: v })}
            text={t('A page of your own with your menu, for delivery and pickup. No app and no account needed.')}>
            {was.on && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <bdi dir="ltr" className="min-w-0 max-w-full truncate rounded-lg bg-paper px-3 py-2 font-mono text-xs text-ink">{link}</bdi>
                <Button size="sm" variant="outline" onClick={copy}><Copy className="size-3.5" aria-hidden /> {t('Copy the link')}</Button>
                <a href={link} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-[var(--ui-btn-radius)] px-3 text-xs font-medium text-gold-ink hover:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60">
                  <ExternalLink className="size-3.5" aria-hidden /> {t('Open the page')}</a>
              </div>
            )}
          </Place>
          {!shop && <Place title={t('The Everwake directory')} on={n.on && n.listed} ro={ro || !n.on} onChange={v => set({ listed: v })}
            text={t('People looking for food near them find you beside other restaurants, by area and by dish.')}>
            {was.on && was.listed && (
              <a href={`${origin}/eat`} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-gold-ink hover:underline">
                <ExternalLink className="size-3.5" aria-hidden /> {t('Open the directory')}</a>
            )}
          </Place>}
          {!shop && <Place title={t('AI assistants')} on={n.on && n.assistants} ro={ro || !n.on} onChange={v => set({ assistants: v })}
            text={t('Someone asks ChatGPT, Claude or another assistant that has Everwake for food. It finds your dishes and fills the cart; they check it, confirm and pay on your page.')} />}
          {!n.on && !shop && <p className="py-3 text-xs text-muted">{t('The directory and the assistants open with your ordering page.')}</p>}
        </div>
      </Card>

      {/* 2 · what they see */}
      <Card title={t('What customers see')}>
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-5">
            {!shop && <fieldset disabled={ro}>
              <legend className="text-sm font-medium text-ink">{t('Your kind of food')}</legend>
              <p className="mt-0.5 text-xs text-muted">{t('Up to {n}. People and assistants search by these.', { n: MOST })}</p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {kinds.map(c => {
                  const on = n.cuisines.includes(c), full = !on && n.cuisines.length >= MOST;
                  return (
                    <button key={c} type="button" aria-pressed={on} disabled={full} onClick={() => toggleKind(c)}
                      className={cx('inline-flex h-9 items-center gap-1 rounded-full border px-3.5 text-sm transition-[background-color,border-color,transform] duration-150 active:scale-[.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60',
                        on ? 'border-navy bg-navy text-white' : 'border-hairline bg-white text-ink hover:border-ink/30 disabled:opacity-45 disabled:hover:border-hairline')}>
                      {on && <Check className="size-3.5" aria-hidden />}{cuisineName(c, lang)}
                    </button>
                  );
                })}
              </div>
            </fieldset>}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('About you, in Arabic')} hint={t('One or two sentences, shown under your name.')}>
                <Textarea dir="rtl" rows={3} maxLength={240} disabled={ro} value={n.about_ar} onChange={e => set({ about_ar: e.target.value })} />
              </Field>
              <Field label={t('About you, in English')} hint={t('Empty = visitors reading in English see the Arabic.')}>
                <Textarea dir="ltr" rows={3} maxLength={240} disabled={ro} value={n.about_en} onChange={e => set({ about_en: e.target.value })} />
              </Field>
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium text-ink">{shop ? t('The top of your page') : t('How you look in the directory')}</p>
            <Sign name={(lang === 'en' && row.name_en) || row.name_ar} kinds={cuisineList(n.cuisines.slice(0, 3), lang)} color={brand.color || null} logo={brand.logo_url || null}
              cover={n.cover_url || (shop ? null : facts.photo)} line={[n.delivery && t('Delivery'), n.pickup && t('Pickup')].filter(Boolean).join(' · ')} open={t('Open now')} />
            <input ref={pick} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void cover(f); e.target.value = ''; }} />
            {!ro && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" busy={uploading} onClick={() => pick.current?.click()}><ImagePlus className="size-3.5" aria-hidden /> {n.cover_url ? t('Change the photo') : t('Add a photo')}</Button>
                {n.cover_url && <Button size="sm" variant="ghost" onClick={() => set({ cover_url: '' })}>{t('Remove it')}</Button>}
              </div>
            )}
            <p className="mt-2 text-xs text-muted">{n.cover_url ? t('Also at the top of your ordering page.') : shop ? t('A wide photo of your shop or its shelves. Without one, your logo is shown.') : t('A wide photo of your best dish. Without one, a dish photo from your menu is used.')}</p>
          </div>
        </div>
      </Card>

      {shop && was.on && <PrintQr link={link} name={row.name_ar} branch={facts.branches.length === 1 ? facts.branches[0].name_ar : null} brand={brand} />}

      {/* 3 · how they get it and pay */}
      <Card title={t('How customers get it and pay')}>
        <div className="grid gap-6 lg:grid-cols-2">
          <fieldset disabled={ro} className="space-y-1.5">
            <legend className="mb-1 text-sm font-medium text-ink">{t('How they get it')}</legend>
            <Tick checked={n.delivery} onChange={v => set({ delivery: v })} label={t('Delivery')}
              hint={facts.zones ? t('To your {n} delivery zones, at each zone’s fee and minimum.', { n: facts.zones }) : t('You have no delivery zones yet.')} />
            <Tick checked={n.pickup} onChange={v => set({ pickup: v })} label={t('Pickup')}
              hint={t('From {n} branches that accept pickup.', { n: pickupBranches })} />
          </fieldset>
          <fieldset disabled={ro} className="space-y-1.5">
            <legend className="mb-1 text-sm font-medium text-ink">{t('How they pay')}</legend>
            <Tick checked={n.card} onChange={v => set({ card: v })} label={t('Card or wallet, online')}
              hint={facts.paymob ? t('Paid on Paymob first; then the kitchen gets the order.') : t('Paymob is not connected, so customers don’t see this yet.')} />
            <Tick checked={n.cash} onChange={v => set({ cash: v })} label={t('Cash')} hint={t('To the driver, or at the counter for pickup.')} />
          </fieldset>
        </div>
        {n.cash && (
          <fieldset disabled={ro} className="mt-6 border-t border-hairline/70 pt-5">
            <legend className="sr-only">{t('When someone picks cash')}</legend>
            <p aria-hidden className="mb-2 text-sm font-medium text-ink">{t('When someone picks cash')}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Choice name="cash" checked={n.cash_confirm === 'whatsapp'} onChange={() => set({ cash_confirm: 'whatsapp' })}
                title={t('They confirm on WhatsApp first')} text={t('One tap sends you a ready message from their number, then the kitchen gets the order. Stops fake orders.')} />
              <Choice name="cash" checked={n.cash_confirm === 'direct'} onChange={() => set({ cash_confirm: 'direct' })}
                title={t('Straight to the kitchen')} text={t('Quicker for the customer. Nothing proves the phone number is theirs.')} />
            </div>
          </fieldset>
        )}
      </Card>

      {!ro && (dirty || (tried && problems.length > 0)) &&
        <SaveBar problem={tried ? problems[0] : undefined} busy={busy} onUndo={() => { setN(was); setTried(false); }} onSave={store} />}
    </div>
  );
}

// the ordering page as a QR code to print: on the door, beside the till, in the delivery bags
function PrintQr({ link, name, branch, brand }: { link: string; name: string; branch: string | null; brand: Brand }) {
  const t = useT();
  const { busy, run } = useAction();
  const [src, setSrc] = useState('');
  useEffect(() => { qrCanvas(link, 480).then(c => setSrc(c.toDataURL()), () => null); }, [link]);
  const save = (blob: Blob, file: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  const card = () => run(async () => {
    await Promise.all(['600', '700', '800'].map(w => document.fonts.load(`${w} 40px ${cairo.style.fontFamily}`, 'امسح واطلب 0123').catch(() => null)));
    const logo = brand.logo_url ? await loadImage(brand.logo_url).catch(() => null) : null;
    save(await toPng(await drawCard({ link, title: name, headline: 'امسح واطلب', offer: 'اطلب من بيتك، نوصلك أو تيجي تستلم من الفرع', branch, phone: '', place: 'من غير تطبيق ولا حساب',
      logo, color: brand.color || '#0B222E', font: cairo.style.fontFamily })), 'qr-order.png');
  });
  return (
    <Card title={t('The QR code of your page')}>
      <div className="flex flex-wrap items-center gap-5">
        {src ? <img src={src} alt={t('The QR code of your page')} className="size-32 rounded-xl border border-hairline bg-white p-1.5" /> : <span className="ew-skeleton size-32 rounded-xl" />}
        <div className="min-w-0 flex-1 basis-64">
          <p className="max-w-[60ch] text-sm leading-relaxed text-muted">{t('Put it on the door, beside the till and in every delivery bag. A customer points their phone at it and your page opens.')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="outline" busy={busy} onClick={card}><Download className="size-4" aria-hidden /> {t('Download a card to print')}</Button>
            <Button variant="ghost" onClick={() => run(async () => save(await toPng(await qrCanvas(link, 1600)), 'qr.png'))}>{t('Only the code')}</Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

function Place({ title, text, on, ro, onChange, children }: { title: string; text: string; on: boolean; ro: boolean; onChange: (v: boolean) => void; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-4 py-4">
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        <p className="mt-0.5 max-w-[65ch] text-sm leading-relaxed text-muted">{text}</p>
        {children}
      </div>
      <Switch checked={on} disabled={ro} onChange={onChange} label={title} />
    </div>
  );
}

// the restaurant's sign in the directory, as at /eat
function Sign({ name, kinds, color, logo, cover, line, open }: { name: string; kinds: string; color: string | null; logo: string | null; cover: string | null; line: string; open: string }) {
  return (
    <div style={brandVars(color)} className="grid min-h-44 grid-cols-[minmax(0,1fr)_38%] overflow-hidden rounded-[22px] bg-[var(--sign)] text-[var(--sign-on)]">
      <div className="flex flex-col justify-between gap-4 p-4">
        <div>
          <p className="board text-[30px]">{name}</p>
          {kinds && <p className="mt-1 text-sm">{kinds}</p>}
        </div>
        <p className="text-sm leading-relaxed"><span className="block font-semibold">{open}</span>{line}</p>
      </div>
      {cover ? <img src={cover} alt="" className="size-full object-cover" />
        : <div className="flex items-center justify-center bg-[var(--brand-wash)]">
            {logo ? <img src={logo} alt="" className="size-16 rounded-2xl object-cover" /> : <span aria-hidden className="board text-[64px] text-[var(--brand-deep)]">{name.slice(0, 1)}</span>}
          </div>}
    </div>
  );
}

// a phone's photo is far bigger than the page needs: at most 1600 pixels wide, as JPEG
async function smaller(f: File): Promise<Blob> {
  try {
    const img = await createImageBitmap(f);
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok, bad) => c.toBlob(b => (b ? ok(b) : bad(new Error('no picture'))), 'image/jpeg', 0.85));
  } catch { return f; }
}
