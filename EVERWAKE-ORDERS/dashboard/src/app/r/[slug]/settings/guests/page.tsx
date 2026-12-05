'use client';
import { BellRing, ChevronDown, Gift, MessageCircle, PhoneCall, RotateCcw, Star } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTenantRow } from '@/components/settings/useTenantRow';
import { Badge, Button, Card, Field, Input, Select, Spinner, Switch, Tabs, Textarea } from '@/components/ui';
import { useTenant } from '@/components/tenant';
import { cx } from '@/lib/format';
import { useLang, useT } from '@/lib/i18n';
import { sb } from '@/lib/supabase/client';
import type { FollowupSetting, Offer, RetentionSettings } from '@/lib/types';

type Lang = 'ar' | 'en';
type FuKey = keyof RetentionSettings['followups'];

// a gift given by code only (Offers → "Reward only")
const isReward = (o: Offer) => !!o.promo_code?.startsWith('RW-');
const clamp = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

// Guests who ordered by QR: how they hear "ready", the welcome gift, the
// rating after the meal, bring-a-friend, and the WhatsApp follow-ups that
// bring them back. Everything lives in settings.retention; one Save.
export default function GuestsSettings() {
  const { tenant, brand, base, can } = useTenant();
  const { row, save, busy } = useTenantRow();
  const { t, lang: uiLang } = useLang();
  const [r, setR] = useState<RetentionSettings | null>(null);
  const [saved, setSaved] = useState('');
  const [defaults, setDefaults] = useState<RetentionSettings | null>(null);
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [lang, setLang] = useState<Lang>('ar');
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!row) return;
    let gone = false;
    Promise.all([
      sb().rpc('retention_settings', { p_settings: row.settings }),
      sb().rpc('retention_settings', { p_settings: {} }),
      sb().from('offers').select('*').eq('tenant_id', tenant.id).order('priority')
    ]).then(([cur, def, of]) => {
      if (gone) return;
      const v = cur.data as RetentionSettings;
      setR(v); setSaved(JSON.stringify(v));
      setDefaults(def.data as RetentionSettings);
      setOffers((of.data as Offer[]) || []);
    });
    return () => { gone = true; };
  }, [row, tenant.id]);

  const rewards = useMemo(() => (offers || []).filter(isReward), [offers]);
  if (!row || !r || !offers || !defaults) return <Spinner />;

  const ro = !can.edit;
  const dirty = JSON.stringify(r) !== saved;
  const set = <K extends keyof RetentionSettings>(k: K, v: Partial<RetentionSettings[K]>) =>
    setR(p => p && ({ ...p, [k]: typeof v === 'object' && v !== null ? { ...(p[k] as object), ...v } : v }));
  const setFu = (k: FuKey, v: Partial<FollowupSetting>) =>
    setR(p => p && ({ ...p, followups: { ...p.followups, [k]: { ...p.followups[k], ...v } } }));

  const offerById = (id?: string | null) => offers.find(o => o.id === id) || null;
  const offerName = (id: string | null | undefined, l: Lang) => {
    const o = offerById(id);
    return o ? ((l === 'en' && o.title_en) || o.title_ar) : '';
  };
  const welcomeGift = offerById(r.welcome.offer_id);
  const friendGift = offerById(r.referral.friend_offer_id) || welcomeGift;
  const guestGift = offerById(r.referral.offer_id) || welcomeGift;

  // what stops a save
  const problems: string[] = [];
  if (!r.ready_alert.push && !r.ready_alert.whatsapp) problems.push(t('Keep at least one way to tell guests their order is ready.'));
  if (r.welcome.on && !welcomeGift) problems.push(t('Pick the welcome gift, or switch the welcome gift off.'));
  if (r.feedback.google_url.trim() && !/^https:\/\/\S+$/.test(r.feedback.google_url.trim())) problems.push(t('The Google link must start with https://'));

  const store = () => {
    setTried(true);
    if (problems.length) return;
    const clean: RetentionSettings = {
      ...r,
      feedback: { ...r.feedback, google_url: r.feedback.google_url.trim() },
      welcome: { ...r.welcome, valid_days: clamp(r.welcome.valid_days, 1, 365, 14) },
      referral: { ...r.referral, valid_days: clamp(r.referral.valid_days, 1, 365, 14) },
      max_per_week: clamp(r.max_per_week, 1, 7, 2),
      // the follow-ups and the friend's link need the address of this site
      site_url: window.location.origin
    };
    void save({ settings: { ...row.settings, retention: clean } }, t('Saved')).then(ok => {
      if (ok) { setR(clean); setSaved(JSON.stringify(clean)); setTried(false); }
    });
  };

  // the sample words in the previews
  const restaurant = (l: Lang) => (l === 'en' && row.name_en) || row.name_ar;
  const sampleDate = (days: number) => {
    const d = new Date(Date.now() + clamp(days, 1, 365, 14) * 864e5);
    return `${d.getDate()}/${d.getMonth() + 1}`;
  };
  const sample = (l: Lang, extra: Record<string, string>) => ({
    name: l === 'en' ? 'Mona' : 'منى', friend: l === 'en' ? 'Ahmed' : 'أحمد', restaurant: restaurant(l), code: 'K7QX3M',
    link: `${typeof window === 'undefined' ? '' : window.location.origin}/q/…?ref=K7QX3M`, days: '3', ...extra
  });
  const fill = (tpl: string, vars: Record<string, string>) =>
    Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v || '…'), tpl || '').trim();
  const footer = (l: Lang) => (l === 'en' ? r.stop_footer_en : r.stop_footer_ar);

  const offerSelect = (value: string | null | undefined, onChange: (v: string | null) => void, empty: string) => (
    <Select value={value || ''} disabled={ro} onChange={e => onChange(e.target.value || null)}>
      <option value="">{empty}</option>
      {rewards.map(o => <option key={o.id} value={o.id}>{offerName(o.id, uiLang)}{o.is_active ? '' : ` (${t('off')})`}</option>)}
      {value && !rewards.some(o => o.id === value) && offerById(value) && <option value={value}>{offerName(value, uiLang)}</option>}
    </Select>
  );
  const noRewards = !rewards.length && (
    <div className="rounded-xl bg-gold-wash p-3.5 text-sm text-gold-ink">
      {t('You have no reward-only offers yet. In Offers, make one (say, a free dessert) and tick “Reward only”, then pick it here.')}{' '}
      <Link href={`${base}/offers`} className="font-medium underline underline-offset-2">{t('Go to Offers')}</Link>
    </div>
  );

  return (
    <div className="space-y-4 pb-24">
      {/* 1 · ready */}
      <Card title={t('How guests hear their order is ready')}>
        <p className="mb-3 text-sm text-muted">{t('The guest turns it on from the order page after ordering by QR. Give them at least one way.')}</p>
        <div className="grid gap-2.5 lg:grid-cols-3">
          <Way icon={BellRing} checked={r.ready_alert.push} disabled={ro || (r.ready_alert.push && !r.ready_alert.whatsapp)}
            onChange={v => set('ready_alert', { push: v })} title={t('Their phone rings')}
            text={t('A notification with sound and vibration, even when the phone is locked or they are in another app. Android works from the browser; an iPhone after “Add to Home Screen” — the page shows them how.')} />
          <Way icon={MessageCircle} checked={r.ready_alert.whatsapp} disabled={ro || (r.ready_alert.whatsapp && !r.ready_alert.push)}
            onChange={v => set('ready_alert', { whatsapp: v })} title={t('A WhatsApp message')}
            text={t('The guest sends a short code to your WhatsApp once, and “ready” arrives there with WhatsApp’s own sound.')} />
          <Way icon={PhoneCall} checked={false} disabled onChange={() => {}} title={t('A phone call')}
            badge={<Badge tone="neutral">{t('Needs WhatsApp Cloud')}</Badge>}
            text={t('Calling a guest needs the official WhatsApp Cloud API; the number you connect today cannot place calls. It switches on here once your number moves to it.')} />
        </div>
        {(r.ready_alert.push !== r.ready_alert.whatsapp) && !ro && (
          <p className="mt-2.5 text-xs text-muted">{t('One way has to stay on — switch the other on first to turn this one off.')}</p>
        )}
      </Card>

      {/* 2 · welcome gift */}
      <Card title={<span className="flex items-center gap-2"><Gift className="size-4 text-gold-ink" aria-hidden /> {t('Welcome gift')}</span>}
        action={<OnOff on={r.welcome.on} ro={ro} onChange={v => set('welcome', { on: v })} label={t('Welcome gift')} />}>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-4">
            <p className="text-sm text-muted">{t('Before the menu, a new guest is offered a gift for their name and phone. They get a code of their own — on the screen and on WhatsApp.')}</p>
            {noRewards || (
              <Field label={t('The gift')} hint={t('Only reward-only offers are listed: they are never on the menu or mentioned by the agent.')}>
                {offerSelect(r.welcome.offer_id, v => set('welcome', { offer_id: v }), t('Pick a gift'))}
              </Field>
            )}
            {tried && r.welcome.on && !welcomeGift && <p role="alert" className="text-sm font-medium text-critical">{t('Pick the welcome gift, or switch the welcome gift off.')}</p>}
            <fieldset disabled={ro}>
              <legend className="mb-1.5 text-sm font-medium text-ink">{t('When can they use it?')}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                <Choice checked={r.welcome.usable === 'next_visit'} onChange={() => set('welcome', { usable: 'next_visit' })} name="usable"
                  title={t('From their next visit')} text={t('Brings them back — the code works from tomorrow.')} />
                <Choice checked={r.welcome.usable === 'today'} onChange={() => set('welcome', { usable: 'today' })} name="usable"
                  title={t('Today, on this order')} text={t('Sweetens the first order; the code fills in at checkout.')} />
              </div>
            </fieldset>
            <Field label={t('Valid for')} hint={t('Days from when it can first be used.')}>
              <Days value={r.welcome.valid_days} disabled={ro} onChange={v => set('welcome', { valid_days: v })} />
            </Field>
            <fieldset disabled={ro} className="space-y-2">
              <legend className="mb-1.5 text-sm font-medium text-ink">{t('On the gift form')}</legend>
              <Tick checked={r.welcome.ask_birthday} onChange={v => set('welcome', { ask_birthday: v })}
                label={t('Ask for their birthday')} hint={t('Needed for the birthday gift. Always optional for the guest.')} />
              <Tick checked={r.welcome.ask_email} onChange={v => set('welcome', { ask_email: v })} label={t('Ask for their email')} hint={t('Optional for the guest.')} />
              <Tick checked={r.welcome.optin_default} onChange={v => set('welcome', { optin_default: v })}
                label={t('Tick “Send me offers on WhatsApp” for them')} hint={t('They can untick it. Only guests who leave it ticked get the follow-ups below.')} />
              <Tick checked={r.welcome.send_whatsapp} onChange={v => set('welcome', { send_whatsapp: v })}
                label={t('Also send the code on WhatsApp')} hint={t('From your WhatsApp number, so the code is never lost.')} />
            </fieldset>
            {r.welcome.send_whatsapp && (
              <Disclosure label={t('The WhatsApp message')}>
                <Message lang={lang} setLang={setLang} ro={ro}
                  value={lang === 'en' ? r.welcome.text_en : r.welcome.text_ar}
                  dflt={lang === 'en' ? defaults.welcome.text_en : defaults.welcome.text_ar}
                  onChange={v => set('welcome', lang === 'en' ? { text_en: v } : { text_ar: v })}
                  vars={['restaurant', 'offer', 'code', 'when', 'date']}
                  preview={fill(lang === 'en' ? r.welcome.text_en : r.welcome.text_ar, sample(lang, {
                    offer: offerName(r.welcome.offer_id, lang),
                    when: r.welcome.usable === 'today' ? (lang === 'en' ? 'Use it today' : 'تقدر تستخدمه النهارده') : (lang === 'en' ? 'Use it from tomorrow' : 'تقدر تستخدمه من بكرة'),
                    date: sampleDate(r.welcome.valid_days) }))} t={t} />
              </Disclosure>
            )}
          </div>
          <GiftPreview color={brand.color} title={welcomeGift?.title_ar || t('Pick a gift')} on={r.welcome.on}
            when={r.welcome.usable === 'today' ? 'تقدر تستخدمها في الطلب ده' : `صالحة من زيارتك الجاية، لمدة ${clamp(r.welcome.valid_days, 1, 365, 14)} يوم`} t={t} />
        </div>
      </Card>

      {/* 3 · rating */}
      <Card title={<span className="flex items-center gap-2"><Star className="size-4 text-gold-ink" aria-hidden /> {t('Rating after the meal')}</span>}
        action={<OnOff on={r.feedback.on} ro={ro} onChange={v => set('feedback', { on: v })} label={t('Rating after the meal')} />}>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-4">
            <p className="text-sm text-muted">{t('When the order is picked up, the order page asks for 1 to 5 stars.')}</p>
            <Field label={t('Your Google review link')}
              hint={t('In your Google Business Profile, choose “Ask for reviews” and copy the link. Empty = no Google button.')}>
              <Input dir="ltr" inputMode="url" placeholder="https://g.page/r/…/review" disabled={ro} value={r.feedback.google_url}
                aria-invalid={tried && problems.includes(t('The Google link must start with https://')) || undefined}
                onChange={e => set('feedback', { google_url: e.target.value })} />
            </Field>
            {tried && r.feedback.google_url.trim() && !/^https:\/\/\S+$/.test(r.feedback.google_url.trim()) &&
              <p role="alert" className="text-sm font-medium text-critical">{t('The Google link must start with https://')}</p>}
            <Field label={t('A low rating is')}>
              <Select value={r.feedback.low_stars} disabled={ro} onChange={e => set('feedback', { low_stars: Number(e.target.value) })} className="sm:w-64">
                {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n === 1 ? t('1 star') : t('{n} stars or fewer', { n })}</option>)}
              </Select>
            </Field>
            <fieldset disabled={ro}>
              <Tick checked={r.feedback.notify_owner} onChange={v => set('feedback', { notify_owner: v })}
                label={t('Send low ratings to the branch’s WhatsApp too')} hint={t('They always reach your inbox, with the order and the guest’s words.')} />
            </fieldset>
          </div>
          <div className="space-y-2 text-sm" aria-label={t('What the guest sees')}>
            <Path stars={`${r.feedback.low_stars + 1}–5`} text={r.feedback.google_url.trim() ? t('“Thank you!” and a button to review you on Google') : t('“Thank you!” (add your Google link to ask for a review)')} good />
            <Path stars={r.feedback.low_stars === 1 ? '1' : `1–${r.feedback.low_stars}`} text={t('“What went wrong?” — their answer goes to you, never to Google')} />
          </div>
        </div>
      </Card>

      {/* 4 · bring a friend */}
      <Card title={t('Bring a friend')}
        action={<OnOff on={r.referral.on} ro={ro} onChange={v => set('referral', { on: v })} label={t('Bring a friend')} />}>
        <div className="space-y-4">
          <p className="text-sm text-muted">{t('After their order, the guest gets a link to send a friend. The friend gets a gift; when the friend orders, the guest gets one too.')}</p>
          {noRewards || (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('The friend gets')}>{offerSelect(r.referral.friend_offer_id, v => set('referral', { friend_offer_id: v }), t('The welcome gift'))}</Field>
              <Field label={t('The guest gets, when the friend orders')}>{offerSelect(r.referral.offer_id, v => set('referral', { offer_id: v }), t('The welcome gift'))}</Field>
            </div>
          )}
          {r.referral.on && (!friendGift || !guestGift) && rewards.length > 0 && (
            <p className="text-sm text-gold-ink">{t('Pick both gifts (or a welcome gift) — until then the card is not shown to guests.')}</p>
          )}
          <Field label={t('The guest’s gift is valid for')}>
            <Days value={r.referral.valid_days} disabled={ro} onChange={v => set('referral', { valid_days: v })} />
          </Field>
          <Disclosure label={t('The WhatsApp message with the guest’s gift')}>
            <Message lang={lang} setLang={setLang} ro={ro}
              value={lang === 'en' ? r.referral.reward_text_en : r.referral.reward_text_ar}
              dflt={lang === 'en' ? defaults.referral.reward_text_en : defaults.referral.reward_text_ar}
              onChange={v => set('referral', lang === 'en' ? { reward_text_en: v } : { reward_text_ar: v })}
              vars={['friend', 'restaurant', 'offer', 'code', 'date']}
              preview={fill(lang === 'en' ? r.referral.reward_text_en : r.referral.reward_text_ar, sample(lang, {
                offer: offerName(guestGift?.id, lang), date: sampleDate(r.referral.valid_days) }))} t={t} />
          </Disclosure>
        </div>
      </Card>

      {/* 5 · follow-ups */}
      <Card title={t('WhatsApp follow-ups')}>
        <p className="mb-4 text-sm text-muted">
          {t('Sent from your WhatsApp number to guests who ticked “Send me offers”. The gift reminder also goes to anyone with an unused gift, since they asked for it. Each message ends with how to stop them, and STOP works.')}
        </p>
        <div className="divide-y divide-hairline/70 rounded-xl border border-hairline">
          {([
            { k: 'expiry', title: t('Their gift is running out'), timing: 'days_before', label: t('Days before it runs out'),
              when: (n: number) => t('{n} days before an unused gift runs out', { n }), offer: false, vars: ['name', 'restaurant', 'offer', 'code', 'date', 'days'] },
            { k: 'birthday', title: t('Birthday gift'), timing: 'days_before', label: t('Days before their birthday'),
              when: (n: number) => t('{n} days before their birthday, once a year', { n }), offer: true, vars: ['name', 'restaurant', 'offer', 'code', 'date'] },
            { k: 'winback', title: t('We miss you'), timing: 'after_days', label: t('Days without an order'),
              when: (n: number) => t('After {n} days without an order, at most once in 90 days', { n }), offer: true, vars: ['name', 'restaurant', 'offer', 'code', 'date'] },
            { k: 'referral', title: t('Bring a friend'), timing: 'after_days', label: t('Days after their visit'),
              when: (n: number) => t('{n} days after a visit, once', { n }), offer: false, vars: ['name', 'restaurant', 'link', 'friend_offer', 'offer'] }
          ] as const).map(f => {
            const v = r.followups[f.k];
            const d = defaults.followups[f.k];
            const n = Number(v[f.timing] ?? d[f.timing] ?? 7);
            const giftId = f.k === 'referral' ? guestGift?.id : f.k === 'expiry' ? welcomeGift?.id : (offerById(v.offer_id) || welcomeGift)?.id;
            const off = f.k === 'referral' && !r.referral.on;
            return (
              <FollowupRow key={f.k} title={f.title} when={off ? t('Off while Bring a friend is off') : f.when(n)} on={v.on && !off} ro={ro || off}
                onToggle={x => setFu(f.k, { on: x })}>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label={f.label}>
                    <Days value={n} disabled={ro} min={f.timing === 'after_days' && f.k === 'winback' ? 7 : 0} max={f.k === 'winback' ? 365 : 60}
                      onChange={x => setFu(f.k, { [f.timing]: x })} />
                  </Field>
                  {f.offer && (
                    <>
                      <Field label={t('The gift')}>{offerSelect(v.offer_id, x => setFu(f.k, { offer_id: x }), t('The welcome gift'))}</Field>
                      <Field label={t('Valid for')}><Days value={v.valid_days ?? 14} disabled={ro} onChange={x => setFu(f.k, { valid_days: x })} /></Field>
                    </>
                  )}
                </div>
                {f.offer && !giftId && <p className="text-sm text-gold-ink">{t('Pick a gift (or a welcome gift) — without one this message is not sent.')}</p>}
                <Message lang={lang} setLang={setLang} ro={ro}
                  value={lang === 'en' ? v.text_en : v.text_ar} dflt={lang === 'en' ? d.text_en : d.text_ar}
                  onChange={x => setFu(f.k, lang === 'en' ? { text_en: x } : { text_ar: x })} vars={[...f.vars]}
                  preview={[fill(lang === 'en' ? v.text_en : v.text_ar, sample(lang, {
                    offer: offerName(giftId, lang), friend_offer: offerName(friendGift?.id, lang),
                    date: sampleDate(f.offer ? (v.valid_days ?? 14) : f.k === 'expiry' ? n : r.referral.valid_days) })), footer(lang)].filter(Boolean).join('\n\n')} t={t} />
              </FollowupRow>
            );
          })}
        </div>
      </Card>

      {/* 6 · limits */}
      <Card title={t('Limits')}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('No follow-ups from')} hint={t('Messages due at night wait for the morning. “Ready” alerts are never held.')}>
            <Input type="time" dir="ltr" disabled={ro} value={r.quiet_hours.from} onChange={e => set('quiet_hours', { from: e.target.value })} />
          </Field>
          <Field label={t('Until')}>
            <Input type="time" dir="ltr" disabled={ro} value={r.quiet_hours.to} onChange={e => set('quiet_hours', { to: e.target.value })} />
          </Field>
          <Field label={t('At most, per guest per week')}>
            <Select value={r.max_per_week} disabled={ro} onChange={e => setR({ ...r, max_per_week: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 7].map(n => <option key={n} value={n}>{n === 1 ? t('1 message') : t('{n} messages', { n })}</option>)}
            </Select>
          </Field>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label={t('Last line of every follow-up (Arabic)')}>
            <Input dir="rtl" disabled={ro} value={r.stop_footer_ar} onChange={e => setR({ ...r, stop_footer_ar: e.target.value })} />
          </Field>
          <Field label={t('Last line of every follow-up (English)')}>
            <Input dir="ltr" disabled={ro} value={r.stop_footer_en} onChange={e => setR({ ...r, stop_footer_en: e.target.value })} />
          </Field>
        </div>
      </Card>

      {/* one save for the whole page */}
      {!ro && (dirty || (tried && problems.length > 0)) && (
        <div className="ew-pop sticky bottom-[5.25rem] z-20 lg:bottom-4 flex flex-wrap items-center gap-3 rounded-2xl border border-hairline bg-white/95 p-3 ps-4 shadow-lg backdrop-blur">
          <p className="min-w-0 flex-1 text-sm" role={tried && problems.length ? 'alert' : undefined}>
            {tried && problems.length ? <span className="font-medium text-critical">{problems[0]}</span> : t('You have changes that are not saved.')}
          </p>
          <Button variant="ghost" onClick={() => { setR(JSON.parse(saved)); setTried(false); }}>{t('Undo')}</Button>
          <Button variant="gold" busy={busy} onClick={store}>{t('Save')}</Button>
        </div>
      )}
    </div>
  );
}

// ---- pieces ------------------------------------------------------------------------

// *bold* the way WhatsApp shows it
function waBold(text: string) {
  return text.split(/(\*[^*\n]+\*)/g).map((part, i) =>
    /^\*[^*\n]+\*$/.test(part) ? <strong key={i} className="font-semibold">{part.slice(1, -1)}</strong> : part);
}

function OnOff({ on, ro, onChange, label }: { on: boolean; ro: boolean; onChange: (v: boolean) => void; label: string }) {
  const t = useT();
  return (
    <span className="flex items-center gap-2 text-sm font-medium">
      <span className={on ? 'text-positive' : 'text-muted'}>{on ? t('Switched on') : t('Switched off')}</span>
      <Switch checked={on} disabled={ro} onChange={onChange} label={label} />
    </span>
  );
}

function Way({ icon: Icon, checked, disabled, onChange, title, text, badge }: {
  icon: typeof BellRing; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; title: string; text: string; badge?: ReactNode;
}) {
  return (
    <label className={cx('flex gap-3 rounded-xl border p-3.5 transition-colors duration-150',
      checked ? 'border-navy/40 bg-paper' : 'border-hairline', disabled && !checked ? 'cursor-not-allowed' : 'cursor-pointer')}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)}
        className="mt-1 size-4 shrink-0 accent-[#0B222E] disabled:cursor-not-allowed" />
      <span className="min-w-0">
        <span className={cx('flex flex-wrap items-center gap-2 font-medium', disabled && !checked ? 'text-muted' : 'text-ink')}>
          <Icon className="size-4" aria-hidden /> {title} {badge}
        </span>
        <span className="mt-1 block text-xs leading-relaxed text-muted">{text}</span>
      </span>
    </label>
  );
}

function Choice({ checked, onChange, name, title, text }: { checked: boolean; onChange: () => void; name: string; title: string; text: string }) {
  return (
    <label className={cx('flex cursor-pointer gap-3 rounded-xl border p-3 transition-colors duration-150', checked ? 'border-navy/40 bg-paper' : 'border-hairline')}>
      <input type="radio" name={name} checked={checked} onChange={onChange} className="mt-1 size-4 shrink-0 accent-[#0B222E]" />
      <span><span className="block text-sm font-medium text-ink">{title}</span><span className="block text-xs text-muted">{text}</span></span>
    </label>
  );
}

function Tick({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer gap-2.5 py-1">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[#0B222E]" />
      <span><span className="block text-sm text-ink">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
    </label>
  );
}

function Days({ value, onChange, disabled, min = 1, max = 365 }: { value: number; onChange: (v: number) => void; disabled?: boolean; min?: number; max?: number }) {
  const t = useT();
  return (
    <span className="flex items-center gap-2">
      <Input type="number" inputMode="numeric" dir="ltr" min={min} max={max} disabled={disabled} className="max-w-28"
        value={Number.isFinite(value) ? value : ''} onChange={e => onChange(e.target.value === '' ? NaN : Number(e.target.value))}
        onBlur={() => onChange(clamp(value, min, max, min))} />
      <span className="text-sm text-muted">{t('days')}</span>
    </span>
  );
}

function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex items-center gap-1.5 text-sm font-medium text-ink hover:text-gold-ink">
        <ChevronDown className={cx('size-4 transition-transform duration-200', open && 'rotate-180')} aria-hidden /> {label}
      </button>
      {open && <div className="ew-pop mt-3">{children}</div>}
    </div>
  );
}

function FollowupRow({ title, when, on, ro, onToggle, children }: {
  title: string; when: string; on: boolean; ro: boolean; onToggle: (v: boolean) => void; children: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div className="flex items-center gap-3 px-4 py-3">
        <Switch checked={on} disabled={ro} onChange={onToggle} label={title} />
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-3 text-start">
          <span className="min-w-0 flex-1">
            <span className={cx('block text-sm font-medium', on ? 'text-ink' : 'text-muted')}>{title}</span>
            <span className="block text-xs text-muted">{when}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-muted">
            {open ? t('Close') : t('Edit')}
            <ChevronDown className={cx('size-4 transition-transform duration-200', open && 'rotate-180')} aria-hidden />
          </span>
        </button>
      </div>
      {open && <div className="ew-pop space-y-4 border-t border-hairline/70 bg-paper/50 px-4 py-4">{children}</div>}
    </div>
  );
}

function Message({ lang, setLang, value, dflt, onChange, vars, preview, ro, t }: {
  lang: Lang; setLang: (l: Lang) => void; value: string; dflt: string; onChange: (v: string) => void;
  vars: string[]; preview: string; ro: boolean; t: ReturnType<typeof useT>;
}) {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium text-ink">{t('The message')}</span>
          <Tabs size="sm" value={lang} onChange={setLang} tabs={[{ value: 'ar', label: t('Arabic') }, { value: 'en', label: t('English') }]} />
        </div>
        <Textarea dir={lang === 'ar' ? 'rtl' : 'ltr'} rows={4} disabled={ro} value={value} aria-label={t('The message')} onChange={e => onChange(e.target.value)} />
        <p className="text-xs leading-relaxed text-muted">
          {t('Filled in for each guest:')} {vars.map(v => <code key={v} dir="ltr" className="me-1 rounded bg-paper-sunk px-1">{`{${v}}`}</code>)}
        </p>
      </div>
      <div>
        <p className="mb-1.5 flex items-center justify-between text-sm font-medium text-ink">{t('Preview')}
          {!ro && value !== dflt && (
            <button type="button" className="flex items-center gap-1 text-xs text-muted hover:text-ink" onClick={() => onChange(dflt)}>
              <RotateCcw className="size-3" aria-hidden /> {t('Default')}
            </button>
          )}
        </p>
        <div className="rounded-2xl bg-[#ECE5DD] p-3">
          <p dir={lang === 'ar' ? 'rtl' : 'ltr'} className="bubble rounded-2xl rounded-ss-md bg-white px-3 py-2 text-sm leading-relaxed shadow-sm">
            {preview ? waBold(preview) : <span className="text-muted">{t('(nothing is sent)')}</span>}
          </p>
        </div>
      </div>
    </div>
  );
}

// the gift as a new guest sees it before the menu (in Arabic, as most will)
function GiftPreview({ color, title, when, on, t }: { color?: string; title: string; when: string; on: boolean; t: ReturnType<typeof useT> }) {
  const brand = color || '#B8913F';
  return (
    <div aria-label={t('What the guest sees')} className={cx('self-start transition-opacity duration-200', !on && 'opacity-50')}>
      <p className="mb-1.5 text-sm font-medium text-ink">{t('What the guest sees')}</p>
      <div dir="rtl" className="overflow-hidden rounded-[22px] border border-hairline bg-[#F1F2EF] p-2.5">
        <div className="rounded-2xl bg-white">
          <div className="flex h-20 items-center justify-center rounded-t-2xl" style={{ background: brand }}>
            <Gift className="size-9 text-white" aria-hidden />
          </div>
          <div className="space-y-1.5 p-3.5">
            <p className="text-[15px] font-semibold leading-snug text-[#1D1C1A]">هدية ترحيب ليك</p>
            <p className="text-sm text-[#1D1C1A]">{title}</p>
            <span className="inline-block rounded-full bg-[#F1F2EF] px-2.5 py-1 text-xs font-medium text-[#6E6A64]">{when}</span>
            <div className="mt-2 flex h-10 items-center justify-center rounded-xl text-sm font-semibold text-white" style={{ background: brand }}>خد الهدية</div>
            <p className="text-center text-xs text-[#6E6A64]">مش دلوقتي</p>
          </div>
        </div>
      </div>
      {!on && <p className="mt-1.5 text-xs text-muted">{t('Off: guests go straight to the menu.')}</p>}
    </div>
  );
}

function Path({ stars, text, good }: { stars: string; text: string; good?: boolean }) {
  return (
    <div className={cx('rounded-xl border p-3', good ? 'border-positive/30 bg-positive/5' : 'border-hairline bg-paper')}>
      <p className="flex items-center gap-1.5 font-semibold text-ink" dir="ltr">
        <Star className={cx('size-4', good ? 'fill-[#F2B01E] text-[#A86B00]' : 'text-muted')} aria-hidden /> {stars}
      </p>
      <p className="mt-1 text-xs leading-relaxed text-muted">{text}</p>
    </div>
  );
}
