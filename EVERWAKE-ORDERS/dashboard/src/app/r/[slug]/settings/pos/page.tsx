'use client';
import { ArrowRight, ExternalLink, RefreshCw, Search, TriangleAlert, Unplug } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { PageGuide } from '@/components/guide';
import { Tick } from '@/components/settings/controls';
import { Badge, Button, Card, Field, Input, Modal, Select, Spinner, Switch, Tabs, useAction, useToast } from '@/components/ui';
import { useTenant } from '@/components/tenant';
import { money, timeAgo } from '@/lib/format';
import { useLang, useT } from '@/lib/i18n';
import type { CatalogItem, Lists, Named, Options, Provider } from '@/lib/pos/types';
import { stockChanged } from '@/lib/shop';
import { sb } from '@/lib/supabase/client';
import type { Branch } from '@/lib/types';

interface Job { id: number; kind: 'order' | 'cancel'; status: 'queued' | 'sending' | 'sent' | 'failed' | 'skipped'; attempts: number; last_error: string | null; pos_no: string | null; order_no: string; created_at: string; sent_at: string | null }
interface View {
  id: string; provider: Provider; status: 'setup' | 'on' | 'off'; name: string | null; config: { url?: string; db?: string | null; login?: string }; has_key: boolean;
  branches: Record<string, Named>; options: Options; lists: Lists; catalog: CatalogItem[]; catalog_at: string | null; last_ok_at: string | null; last_error: string | null;
  items: Record<string, { pos_id: string; pos_name: string; matched: 'auto' | 'hand' }>;
  jobs: { sent: number; waiting: number; failed: number; recent: Job[] };
  // a supermarket's thousands of products, counted: there, here, matched, there but not here; and the first unmatched ones
  products: { there: number; ours: number; matched: number; more: number; fee: string | null; open: Dish[] } | null;
}
interface Dish { code: string; name_ar: string; name_en: string | null; price: number | null; orderable?: boolean }
type T = ReturnType<typeof useT>;

const NAME: Record<Provider, string> = { foodics: 'Foodics', odoo: 'Odoo', loyverse: 'Loyverse' };
const post = async (url: string, body: unknown) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})) as { error?: string; id?: string; count?: number; matched?: number };
  if (!r.ok) throw new Error(j.error || 'Something went wrong on our side. Try again');
  return j;
};
// "It refused the order: Closed session" → the sentence in the page's language, then the cashier system's own words
const say = (t: T, msg: string) => { const i = msg.indexOf(': '); return i < 0 ? t(msg) : `${t(msg.slice(0, i))}: ${msg.slice(i + 2)}`; };

// The restaurant's cashier system, connected without a developer. Three things
// are its owner's to say (which branch, which product, how payments are named);
// everything else happens on its own. Each choice saves as it is made.
export default function PosSettings() {
  const { tenant, base, can, shop } = useTenant();
  const { t } = useLang();
  const router = useRouter();
  const params = useSearchParams();
  const [views, setViews] = useState<View[] | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [foodics, setFoodics] = useState(false);
  const [at, setAt] = useState<string>('');
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const { data } = await sb().rpc('pos_view', { p_tenant: tenant.id });
    setViews((data || []) as View[]);
  }, [tenant.id]);
  useEffect(() => {
    if (!can.edit) return;
    void load();
    sb().from('branches').select('*').eq('tenant_id', tenant.id).eq('is_active', true).order('sort').then(({ data }) => setBranches((data || []) as Branch[]));
    if (!shop) sb().from('menu_items').select('code, name_ar, name_en, price, orderable').eq('tenant_id', tenant.id).eq('is_active', true).order('sort').then(({ data }) => setDishes(((data || []) as Dish[]).filter(d => d.orderable)));
    fetch('/api/pos/connect').then(r => r.json()).then(j => setFoodics(!!j.foodics)).catch(() => null);
    const tick = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 20000);
    return () => clearInterval(tick);
  }, [load, tenant.id, can.edit, shop]);
  // back from signing in to Foodics
  useEffect(() => {
    const ok = params.get('connected'), bad = params.get('error');
    if (!ok && !bad) return;
    setNote(ok ? { ok: true, text: t('Foodics is connected. Check the branches and dishes below, then switch it on.') }
      : { ok: false, text: bad === 'expired' ? t('Signing in to Foodics took too long. Try again.') : bad === 'declined' ? t('Foodics was not connected, because access was not allowed there.')
          : bad === 'role' ? t('Only owners and managers can connect a cashier system.') : say(t, bad || '') });
    router.replace(`${base}/settings/pos`);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  if (!can.edit) return <Card><p className="text-sm text-muted">{t('Only owners and managers can connect a cashier system.')}</p></Card>;
  if (!views) return <Spinner />;
  const v = views.find(x => x.id === at) || views[0];
  const left = (['foodics', 'odoo', 'loyverse'] as Provider[]).filter(p => !views.some(x => x.provider === p));

  return (
    <div className="space-y-4 pb-10">
      <PageGuide id="pos" steps={[
        t('Connect the system your cashier uses. We bring its branches and products here; nothing changes there.'),
        t('Check which branch is which, and that each dish has its product. Same names are matched for you.'),
        t('Switch it on. From then on every order from WhatsApp, QR and online is written there with its notes, and nobody types it twice.')
      ]} />
      {note && (
        <p role={note.ok ? 'status' : 'alert'} className={`rounded-xl px-4 py-3 text-sm ${note.ok ? 'bg-positive-wash text-positive' : 'bg-critical-wash text-critical'}`}>{note.text}</p>
      )}
      {views.length > 1 && <Tabs value={v.id} onChange={setAt} tabs={views.map(x => ({ value: x.id, label: NAME[x.provider] }))} />}
      {v && <Connected key={v.id} v={v} branches={branches} dishes={dishes} load={load} base={base}
        more={left.length > 0 && !adding && <Button variant="outline" size="sm" onClick={() => setAdding(true)}>{t('Connect another system')}</Button>} />}
      {left.length > 0 && (!v || adding) && <Connect providers={left} foodics={foodics} tenant={tenant.id} title={v ? t('Connect another system') : t('Which system does your cashier use?')}
            done={async id => { setAdding(false); await load(); if (id) setAt(id); }} />}
    </div>
  );
}

// ---- choosing one, and its key ------------------------------------------------------

function Connect({ providers, foodics, tenant, title, done }: { providers: Provider[]; foodics: boolean; tenant: string; title: string; done: (id?: string) => Promise<void> }) {
  const t = useT();
  const [open, setOpen] = useState<Provider | null>(null);
  const about: Record<Provider, string> = {
    foodics: foodics ? t('Sign in to Foodics and allow Everwake. No key to copy.') : t('Coming: Everwake is waiting for Foodics to open its connection. It appears here once they do.'),
    odoo: t('Odoo 18 or newer, on the Custom plan, Odoo.sh or your own server. The Standard and free plans don’t allow connections.'),
    loyverse: t('With an access token from your Loyverse Back Office.') };
  return (
    <Card title={title}>
      <ul className="-my-5 divide-y divide-hairline/70">
        {providers.map(p => (
          <li key={p} className="py-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <div className="min-w-0 flex-1 basis-56">
                <h3 className="font-semibold text-ink"><bdi>{NAME[p]}</bdi></h3>
                <p className="mt-0.5 max-w-[60ch] text-sm leading-relaxed text-muted">{about[p]}</p>
              </div>
              {p === 'foodics'
                ? foodics ? <a href={`/api/pos/foodics/start?tenant=${tenant}`} className="inline-flex h-10 items-center gap-1.5 rounded-[var(--ui-btn-radius)] bg-navy px-5 text-sm font-medium text-white hover:bg-navy-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60 focus-visible:ring-offset-2">{t('Connect Foodics')} <ArrowRight className="size-4 rtl:rotate-180" aria-hidden /></a>
                  : <Badge>{t('Not yet')}</Badge>
                : open !== p && <Button onClick={() => setOpen(p)} aria-expanded={false}>{p === 'odoo' ? t('Connect Odoo') : t('Connect Loyverse')}</Button>}
            </div>
            {open === p && p !== 'foodics' && <KeyForm provider={p} tenant={tenant} cancel={() => setOpen(null)} done={done} />}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function KeyForm({ provider, tenant, was, cancel, done }: { provider: 'odoo' | 'loyverse'; tenant: string; was?: View['config']; cancel: () => void; done: (id?: string) => Promise<void> }) {
  const t = useT();
  const toast = useToast();
  const [f, setF] = useState({ url: was?.url || '', login: was?.login || '', key: '', db: was?.db || '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await post('/api/pos/connect', { tenant, provider, ...f });
      toast(t('Connected. {n} dishes matched by name', { n: r.matched || 0 }));
      await done(r.id);
    } catch (x) { setError(say(t, x instanceof Error ? x.message : String(x))); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="ew-pop mt-4 grid gap-5 rounded-xl bg-paper p-4 lg:grid-cols-2">
      <div className="space-y-4">
        {provider === 'odoo' && <>
          <Field label={t('Your Odoo address')}><Input dir="ltr" required value={f.url} onChange={e => set({ url: e.target.value })} placeholder="https://mycompany.odoo.com" autoComplete="off" /></Field>
          <Field label={t('The e-mail you sign in to Odoo with')}><Input dir="ltr" required value={f.login} onChange={e => set({ login: e.target.value })} autoComplete="off" /></Field>
        </>}
        <Field label={provider === 'odoo' ? t('The API key') : t('The access token')} hint={t('Kept encrypted. Nobody can read it here again, you included.')}>
          <Input dir="ltr" type="password" required value={f.key} onChange={e => set({ key: e.target.value })} autoComplete="new-password" />
        </Field>
        {provider === 'odoo' && <Field label={t('Database name')} hint={t('Only if we ask for it: when one server holds several.')}><Input dir="ltr" value={f.db || ''} onChange={e => set({ db: e.target.value })} autoComplete="off" /></Field>}
        {error && <p role="alert" className="rounded-lg bg-critical-wash px-3 py-2 text-sm text-critical">{error}</p>}
        <div className="flex gap-2">
          <Button type="submit" variant="gold" busy={busy}>{busy ? t('Signing in and reading its products…') : t('Connect')}</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={cancel}>{t('Cancel')}</Button>
        </div>
      </div>
      <div className="text-sm">
        <p className="font-medium text-ink">{provider === 'odoo' ? t('Where to find the key') : t('Where to find the token')}</p>
        <ol className="mt-2 list-decimal space-y-1.5 ps-5 leading-relaxed text-ink/85">
          {provider === 'odoo' ? <>
            <li>{t('In Odoo, press your name at the top, then “My Preferences”.')}</li>
            <li>{t('Open “Account Security” (just “Security” in some versions) and press “New API Key”.')}</li>
            <li>{t('Name it Everwake, choose the longest time offered, and copy the key here.')}</li>
          </> : <>
            <li>{t('Open the Loyverse Back Office, then “Access Tokens”.')} <a href="https://r.loyverse.com/dashboard/#/integrations/tokens" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-gold-ink underline underline-offset-2">{t('Open that page')} <ExternalLink className="size-3" aria-hidden /></a></li>
            <li>{t('Press “+ Add access token”, name it Everwake, leave the end date empty and save.')}</li>
            <li>{t('Copy the token here.')}</li>
          </>}
        </ol>
        <p className="mt-3 text-xs leading-relaxed text-muted">{provider === 'odoo'
          ? t('Your user needs the Administrator role in Point of Sale. In Odoo 19 a key lasts three months at most; when it ends, make a new one and connect again here.')
          : t('Loyverse only takes finished sales, so each order is written there once it is handed over.')}</p>
      </div>
    </form>
  );
}

// ---- one that is connected ----------------------------------------------------------

function Connected({ v, branches, dishes, load, base, more }: { v: View; branches: Branch[]; dishes: Dish[]; load: () => Promise<void>; base: string; more: ReactNode }) {
  const { tenant, stock: shelf, setStock } = useTenant();
  const toast = useToast();
  const { t, lang } = useLang();
  const router = useRouter();
  const { busy, run } = useAction();
  const [picking, setPicking] = useState<Dish | 'fee' | null>(null);
  const [all, setAll] = useState(false);
  const [renew, setRenew] = useState(false);
  const who = NAME[v.provider];
  const nm = (x: { name_ar: string; name_en: string | null }) => (lang === 'en' && x.name_en) || x.name_ar;
  const act = (body: Record<string, unknown>, done?: string) => run(async () => {
    try { await post(`/api/pos/${v.id}`, body); } catch (e) { throw new Error(say(t, e instanceof Error ? e.message : String(e))); }
    await load();
    return true;
  }, done);
  const rpc = (fn: string, args: Record<string, unknown>, done?: string) => run(async () => {
    const { data, error } = await sb().rpc(fn, args);
    if (error) throw new Error(error.message);
    if ((data as { ok?: boolean })?.ok === false) throw new Error(t('That is no longer there. Refresh the page'));
    await load();
  }, done);
  const opt = (o: Options) => act({ action: 'save', options: o }, t('Saved'));

  const places = v.lists.places || [], pays = v.lists.payments || [], charges = v.lists.charges || [];
  const linked = branches.filter(b => v.branches[b.id]).length;
  const P = v.products, total = P ? P.ours : dishes.length, there = P ? P.there : v.catalog.length;
  const missing = P ? P.ours - P.matched : dishes.filter(d => !v.items[d.code]).length;
  const shown = P ? P.open : all ? dishes : dishes.filter(d => !v.items[d.code]).slice(0, 12);
  // a supermarket's products are read only when one is being chosen
  const [full, setFull] = useState<CatalogItem[] | null>(null);
  const pick = (d: Dish | 'fee') => { setPicking(d); if (P && !full) sb().rpc('pos_catalog', { p_id: v.id }).then(({ data }) => setFull((data || []) as CatalogItem[])); };
  const price = (p: number | null) => (p == null ? '' : money(p, tenant.currency_symbol));
  const feeName = v.provider === 'foodics' ? charges.find(c => c.id === v.options.charge_id)?.name : P ? P.fee : v.catalog.find(c => c.id === v.options.charge_id)?.name;
  const stock = v.options.stock ?? v.provider === 'foodics';
  const ready = linked > 0 && missing === 0;

  const turn = async (on: boolean) => {
    const ok = await act({ action: 'save', status: on ? 'on' : 'off' }, on ? t('On: new orders go to {who} from now', { who }) : t('Off: orders stay in Everwake only'));
    if (ok && on && P) setStock({ ...shelf, cashier: 'program' });          // its sales are rung up there from now on
  };
  const retry = (j: Job) => run(async () => {
    const { error } = await sb().rpc('pos_retry', { p_job: j.id });
    if (error) throw new Error(error.message);
    await fetch('/api/outbox/ping', { method: 'POST' }).catch(() => null);
    setTimeout(load, 5000); await load();
  }, t('Sending it again'));
  const asMenu = () => run(async () => {
    const r = await post(`/api/pos/${v.id}`, { action: 'menu' }).catch(e => { throw new Error(say(t, (e as Error).message)); });
    if (P) { toast(t('{n} products brought in', { n: r.count || 0 })); stockChanged(); return load(); }
    router.push(`${base}/menu/import?import=${r.id}`);
  });
  const remove = () => { if (confirm(t('Disconnect {who}? Orders stop going there, and the matches are deleted.', { who }))) void rpc('pos_remove', { p_id: v.id }, t('Disconnected')); };

  const again = v.provider === 'foodics'
    ? <a href={`/api/pos/foodics/start?tenant=${tenant.id}`} className="inline-flex h-8 items-center rounded-[var(--ui-btn-radius)] border border-hairline bg-white px-3.5 text-xs font-medium text-ink hover:border-ink/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60">{t('Sign in to Foodics again')}</a>
    : <Button size="sm" variant="outline" onClick={() => setRenew(true)}>{t('Connect with a new key')}</Button>;

  return (
    <>
      <Card title={<span className="flex flex-wrap items-baseline gap-x-2"><bdi>{who}</bdi>{v.name && v.name !== who && <span className="text-sm font-normal text-muted"><bdi>{v.name}</bdi></span>}</span>}
        action={<span className="flex items-center gap-2 text-sm font-medium"><span className={v.status === 'on' ? 'text-positive' : 'text-muted'}>{v.status === 'on' ? t('Sending orders') : t('Not sending')}</span>
          <Switch checked={v.status === 'on'} disabled={busy} onChange={turn} label={t('Send orders to {who}', { who })} /></span>}>
        {v.last_error && v.status !== 'setup' ? (
          <div role="alert" className="flex gap-2.5 rounded-xl bg-critical-wash px-3.5 py-3 text-sm text-critical">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /><div><p>{say(t, v.last_error)}</p>{v.last_ok_at && <p className="mt-0.5 text-xs">{t('It last answered {ago}.', { ago: timeAgo(v.last_ok_at) })}</p>}
              {/^(The key was refused|Foodics did not give)/.test(v.last_error) && !renew && <div className="mt-2">{again}</div>}</div>
          </div>
        ) : v.status === 'on' ? (
          <p className="text-sm text-ink">{v.jobs.sent ? t('Orders sent there in the last 7 days: {n}.', { n: v.jobs.sent }) : v.provider === 'loyverse' ? t('Waiting for the next order. It goes there once it is handed over.') : t('Waiting for the next order. It goes there the moment it is placed.')}
            {v.last_ok_at && <span className="text-muted"> {t('It last answered {ago}.', { ago: timeAgo(v.last_ok_at) })}</span>}</p>
        ) : (
          <p className="text-sm text-ink">{!linked ? t('First, choose which branch is which below.') : ready ? t('Everything is matched. Switch it on when you are ready.') : t('Match the {n} dishes below, then switch it on. An order with a dish that has no product cannot go through.', { n: missing })}</p>
        )}
        {v.jobs.recent.length > 0 && (
          <ul className="mt-4 divide-y divide-hairline/70 border-t border-hairline/70 text-sm" aria-label={t('Latest orders')}>
            {v.jobs.recent.map(j => (
              <li key={j.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                <bdi className="font-medium tabular-nums text-ink">{j.order_no}</bdi>
                {j.kind === 'cancel' && <span className="text-xs text-muted">{t('cancellation')}</span>}
                <Badge tone={j.status === 'sent' ? 'positive' : j.status === 'failed' ? 'critical' : j.status === 'skipped' ? 'neutral' : 'caution'}>{j.status === 'sent' ? t('It arrived') : j.status === 'failed' ? t('Did not arrive') : j.status === 'skipped' ? t('Not needed') : t('On its way')}</Badge>
                {j.pos_no && !j.pos_no.includes(j.order_no) && <span className="text-xs text-muted">{t('No. there:')} <bdi dir="ltr">{j.pos_no}</bdi></span>}
                <span className="ms-auto text-xs text-muted">{timeAgo(j.sent_at || j.created_at)}</span>
                {j.status === 'failed' && <Button size="sm" variant="outline" disabled={busy} onClick={() => retry(j)}>{t('Send again')}</Button>}
                {j.last_error && j.status !== 'sent' && <p className="basis-full text-xs text-critical">{say(t, j.last_error)}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {renew && v.provider !== 'foodics' && <Card title={t('Connect with a new key')}><div className="-mt-4"><KeyForm provider={v.provider} tenant={tenant.id} was={v.config} cancel={() => setRenew(false)} done={async () => { setRenew(false); await load(); }} /></div></Card>}
      <Card title={t('Which branch is which')}>
        <ul className="-my-2 divide-y divide-hairline/70">
          {branches.map(b => (
            <li key={b.id} className="grid items-center gap-2 py-3 sm:grid-cols-2">
              <label htmlFor={`place-${b.id}`} className="text-sm font-medium text-ink">{nm(b)}</label>
              <Select id={`place-${b.id}`} disabled={busy} value={v.branches[b.id]?.id || ''}
                onChange={e => act({ action: 'save', branches: { ...Object.fromEntries(Object.entries(v.branches).map(([k, p]) => [k, p.id])), [b.id]: e.target.value } }, t('Saved'))}>
                <option value="">{t('Not connected')}</option>
                {places.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </li>
          ))}
        </ul>
      </Card>

      <Card title={t('Dishes and their products')} action={<Button size="sm" variant="ghost" busy={busy} onClick={() => act({ action: 'refresh' }, t('Products updated'))}><RefreshCw className="size-3.5" aria-hidden /> {t('Update')}</Button>}>
        {total === 0 ? (
          <div className="text-sm">
            <p className="text-ink">{t('Your menu here is empty. Bring in the {n} products from {who}, check them, and publish.', { n: there, who })}</p>
            <Button variant="gold" className="mt-3" busy={busy} disabled={!there} onClick={asMenu}>{t('Bring them in as my menu')}</Button>
          </div>
        ) : <>
          <p className="text-sm text-ink">{missing ? t('{a} of {b} dishes have their product. These don’t yet:', { a: total - missing, b: total }) : t('All {n} dishes have their product.', { n: total })}</p>
          {shown.length > 0 && (
            <ul className="mt-3 divide-y divide-hairline/70 border-y border-hairline/70 text-sm">
              {shown.map(d => {
                const m = v.items[d.code];
                return (
                  <li key={d.code} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
                    <span className="min-w-0 flex-1 basis-40"><span className="font-medium text-ink">{nm(d)}</span> <span className="text-xs tabular-nums text-muted">{price(d.price)}</span></span>
                    {m && <span className="min-w-0 truncate text-muted"><bdi>{m.pos_name}</bdi></span>}
                    <Button size="sm" variant={m ? 'ghost' : 'outline'} disabled={busy} onClick={() => pick(d)} aria-label={t('Choose the product for {dish}', { dish: nm(d) })}>{m ? t('Change') : t('Choose the product')}</Button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            {P && missing > shown.length && <span className="text-muted">{t('And {n} more after these.', { n: missing - shown.length })}</span>}
            {!P && (all || dishes.length > shown.length) && <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className="font-medium text-gold-ink hover:underline">{all ? t('Show only the ones without a product') : t('Show all {n} dishes', { n: dishes.length })}</button>}
            {P ? P.more > 0 && <Button size="sm" variant="outline" busy={busy} onClick={asMenu}>{t('Bring in the {n} other products there', { n: P.more })}</Button>
              : <button type="button" onClick={asMenu} disabled={busy || !v.catalog.length} className="font-medium text-gold-ink hover:underline disabled:opacity-50">{t('Add its other products to my menu')}</button>}
            <span className="text-xs text-muted sm:ms-auto">{t('{n} products there, read {ago}', { n: there, ago: timeAgo(v.catalog_at) })}</span>
          </div>
        </>}
      </Card>

      <Card title={t('Payment, delivery and stock')}>
        <div className="grid gap-5 lg:grid-cols-2">
          <Field label={t('An order paid online is recorded there as')} hint={v.provider === 'loyverse' ? undefined : t('A cash order arrives unpaid, and the cashier closes it.')}>
            <Select disabled={busy} value={v.options.pay_card || ''} onChange={e => opt({ pay_card: e.target.value })}>
              <option value="">{t('Not chosen: it arrives unpaid')}</option>
              {pays.filter(p => !p.cash).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
          {v.provider === 'loyverse' && (
            <Field label={t('A cash order is recorded there as')}>
              <Select disabled={busy} value={v.options.pay_cash || ''} onChange={e => opt({ pay_cash: e.target.value })}>
                <option value="">{t('Not chosen')}</option>
                {pays.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
          )}
          {v.provider === 'foodics' ? (
            <Field label={t('The delivery fee goes in as')} hint={t('One of the charges in Foodics whose amount is left open.')}>
              <Select disabled={busy} value={v.options.charge_id || ''} onChange={e => opt({ charge_id: e.target.value })}>
                <option value="">{t('Only written in the note')}</option>
                {charges.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
          ) : (
            <div>
              <p><span className="text-sm font-medium text-ink">{t('The delivery fee goes in as')}</span></p>
              <div className="mt-1.5 flex min-h-10 flex-wrap items-center gap-2 text-sm">
                <span className={feeName ? 'text-ink' : 'text-muted'}>{feeName ? <bdi>{feeName}</bdi> : t('Only written in the note')}</span>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => pick('fee')}>{feeName ? t('Change') : t('Choose a product')}</Button>
                {feeName && <Button size="sm" variant="ghost" disabled={busy} onClick={() => opt({ charge_id: '' })}>{t('Remove it')}</Button>}
              </div>
              <p className="mt-1 text-xs text-muted">{t('Make a product called “Delivery” there, then choose it, so its total equals ours.')}</p>
            </div>
          )}
        </div>
        <fieldset disabled={busy} className="mt-5 space-y-1.5 border-t border-hairline/70 pt-4">
          <legend className="sr-only">{t('What comes back from there')}</legend>
          {P && <p className="pb-2 text-sm leading-relaxed text-ink">{v.provider === 'foodics'
            ? t('What {who} sells comes off the stock here within five minutes. Enter deliveries and counts here, on the Stock page.', { who })
            : t('The stock here is the stock in {who}, within five minutes. Enter deliveries and counts there.', { who })}</p>}
          {P && <Tick checked={v.options.prices !== false} onChange={x => opt({ prices: x })} label={t('Use the prices in {who}', { who })} hint={t('A price you change there changes here within three hours, or at once with “Update”.')} />}
          {(!P || v.provider === 'foodics') && <Tick checked={stock} onChange={x => opt({ stock: x })} label={t('Sold out there means sold out here')}
            hint={v.provider === 'foodics' ? t('Within five minutes, on WhatsApp, the QR menu and your online page. It comes back the same way.') : t('Only if you count stock there: a product with none left stops being sold here, within five minutes.')} />}
          {v.provider !== 'loyverse' && <Tick checked={v.options.status !== false} onChange={x => opt({ status: x })} label={t('Follow the order there')}
            hint={v.provider === 'foodics' ? t('When the kitchen or the driver moves it in Foodics, it moves here and the customer is told.') : t('When the cashier closes or cancels it in Odoo, it changes here and the customer is told.')} />}
        </fieldset>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        {!renew && again}
        {more}
        <Button size="sm" variant="ghost" className="ms-auto" disabled={busy} onClick={remove}><Unplug className="size-3.5" aria-hidden /> {t('Disconnect {who}', { who })}</Button>
      </div>

      <Picker open={!!picking} title={picking === 'fee' ? t('Which product is the delivery fee?') : picking ? t('Which product is “{dish}”?', { dish: nm(picking) }) : ''}
        near={picking === 'fee' ? 'توصيل delivery' : picking ? `${picking.name_ar} ${picking.name_en || ''}` : ''} products={P ? full : v.catalog} price={price}
        now={picking === 'fee' ? v.options.charge_id : picking ? v.items[picking.code]?.pos_id : undefined} onClose={() => setPicking(null)}
        onPick={p => {
          const d = picking; setPicking(null);
          if (d === 'fee') void opt({ charge_id: p?.id || '' });
          else if (d) void rpc('pos_match_by_hand', { p_id: v.id, p_code: d.code, p_pos_id: p?.id || null }, t('Saved'));
        }} />
    </>
  );
}

// ---- one product out of hundreds ------------------------------------------------------

const plain = (s: string) => s.toLowerCase().replace(/[\u064B-\u0652]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
const words = (s: string) => plain(s).split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1);

// the closest names first, and a search for the rest
function Picker({ open, title, near, products, now, price, onPick, onClose }: {
  open: boolean; title: string; near: string; products: CatalogItem[] | null; now?: string; price: (p: number | null) => string; onPick: (p: CatalogItem | null) => void; onClose: () => void;
}): ReactNode {
  const t = useT();
  const [q, setQ] = useState('');
  useEffect(() => { if (open) setQ(''); }, [open, near]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open, onClose]);
  const found = useMemo(() => {
    if (!open || !products) return [];
    const text = (p: CatalogItem) => plain(`${p.name} ${p.name_en || ''}`);
    if (q.trim()) { const ask = words(q).length ? words(q) : [plain(q.trim())]; return products.filter(p => ask.every(w => text(p).includes(w))); }
    const like = words(near), score = (p: CatalogItem) => like.reduce((n, w) => n + (text(p).includes(w) ? w.length : 0), 0);
    return products.map(p => [score(p), p] as const).sort((a, b) => b[0] - a[0]).map(x => x[1]);
  }, [open, q, near, products]);
  return (
    <Modal open={open} onClose={onClose} title={title} footer={now ? <Button variant="ghost" onClick={() => onPick(null)}>{t('No product')}</Button> : undefined}>
      <label className="relative block">
        <span className="sr-only">{t('Search the products')}</span>
        <Search className="pointer-events-none absolute start-3 top-3 size-4 text-muted" aria-hidden />
        <Input autoFocus className="ps-9" value={q} onChange={e => setQ(e.target.value)} placeholder={t('Search the products')} />
      </label>
      {!products ? <Spinner /> : <ul className="-mx-2 mt-3 max-h-[48dvh] overflow-y-auto overscroll-contain">
        {found.slice(0, 60).map(p => (
          <li key={p.id}>
            <button type="button" onClick={() => onPick(p)} aria-current={p.id === now ? 'true' : undefined}
              className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-start text-sm hover:bg-paper focus-visible:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60 aria-[current]:bg-gold-wash">
              <span className="min-w-0 flex-1"><span className="block truncate text-ink"><bdi>{p.name}</bdi></span>{p.category && <span className="block truncate text-xs text-muted"><bdi>{p.category}</bdi></span>}</span>
              <span className="shrink-0 tabular-nums text-muted">{price(p.price)}</span>
            </button>
          </li>
        ))}
        {!found.length && <li className="px-3 py-6 text-center text-sm text-muted">{t('No product with this name. If it is new there, press “Update” first.')}</li>}
        {found.length > 60 && <li className="px-3 py-2 text-xs text-muted">{t('{n} more: write part of the name.', { n: found.length - 60 })}</li>}
      </ul>}
    </Modal>
  );
}
