import 'server-only';
import { adminClient, serverClient } from '../supabase/server';
import { POS } from '.';
import { PosError, type Connection, type Named, type Provider } from './types';

// only an owner or a manager connects a cashier system; the key is then
// read and written with the service role, never sent back to the browser
export async function mayConnect(tenant: string): Promise<boolean> {
  const { data: role } = await (await serverClient()).rpc('member_role', { p_tenant: tenant });
  return role === 'owner' || role === 'manager';
}

const plain = (s: string) => s.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\b(فرع|branch)\b/gu, '').trim();

// signs in, brings the lists and products, matches what has the same name, and
// keeps it all. A first connection stays in setup until the owner turns it on.
export async function connect(tenant: string, provider: Provider, given: { config?: Connection['config']; secret?: string; origin?: string }): Promise<{ id: string; name: string; matched: number }> {
  const db = adminClient(), pos = POS[provider];
  const { data: old } = await db.from('pos_connections').select('id').eq('tenant_id', tenant).eq('provider', provider).maybeSingle();
  const had = old ? (await db.rpc('pos_connection', { p_id: (old as { id: string }).id })).data as Connection : null;
  const c: Connection = { id: had?.id || '', tenant_id: tenant, provider, status: had?.status || 'setup', hook_token: '', lists: {}, catalog: [], branches: had?.branches || {}, options: had?.options || {},
                          config: { ...had?.config, ...given.config }, secret: given.secret || had?.secret || null };
  if (!c.secret) throw new PosError('Write the key first', 'المفتاح ناقص', '', true);
  const me = await pos.check(c);
  c.config = { ...c.config, ...me.config };
  const catalog = await pos.catalog(c);
  const { data: rows } = await db.from('branches').select('id, name_ar, name_en').eq('tenant_id', tenant).eq('is_active', true).order('sort');
  const ours = (rows || []) as { id: string; name_ar: string | null; name_en: string | null }[], places = me.lists.places || [];
  // branches: what was chosen before while it still exists there, then the same name, or the only one
  const branches: Record<string, Named> = {};
  for (const b of ours) {
    const kept = places.find(p => p.id === c.branches[b.id]?.id);
    const same = places.find(p => [b.name_ar, b.name_en].some(n => n && plain(n) === plain(p.name)));
    const pick = kept || same || (ours.length === 1 && places.length === 1 ? places[0] : null);
    if (pick) branches[b.id] = pick;
  }
  const pays = me.lists.payments || [];
  const still = (id?: string) => !id || pays.some(p => p.id === id);
  const options = { ...(!c.options.pay_cash || !still(c.options.pay_cash) ? { pay_cash: pays.find(p => p.cash)?.id || '' } : {}),
                    ...(!c.options.pay_card || !still(c.options.pay_card) ? { pay_card: (pays.find(p => !p.cash && /online|اونلاين|أونلاين|card|visa|فيزا|بطاق|كارت/i.test(p.name)) || pays.find(p => !p.cash))?.id || '' } : {}) };
  const { data, error } = await db.rpc('pos_save', { p_tenant: tenant, p: { provider, name: me.name, secret: given.secret || null, catalog, lists: me.lists, branches, options,
                                                                            config: { ...c.config, catalog_read: Date.now(), ...(given.origin ? { origin: given.origin } : {}) } } });
  if (error) throw new Error(error.message);
  const id = (data as { id: string }).id;
  const { data: m } = await db.rpc('pos_match', { p_id: id });
  if (had?.shop && had.options.prices !== false) await db.rpc('pos_prices', { p_id: id });
  return { id, name: me.name, matched: (m as { matched: number }).matched };
}

export const why = (e: unknown) => e instanceof PosError ? e.message : (console.error('pos', e), 'Something went wrong on our side. Try again');
