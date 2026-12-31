import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE, verify, type Session } from './session';
import { asSystem, forAgency, forPublic, type Db } from './db';
import { translator, dirOf, type Lang, type T } from './i18n';
import { allowed, type Overrides, type Perm, type Role } from './perms';

export type Agency = {
  id: string; slug: string; name: string; name_ar: string; status: string; kind: string; base_currency: string; quote_currency: string; timezone: string;
  agent_name: string; agent_name_ar: string; agent_enabled: boolean; max_discount_pct: number; min_margin_pct: number; quote_valid_hours: number; deposit_pct: number;
  profile: { color?: string; about?: string; phone?: string; email?: string; permissions?: Overrides; [k: string]: unknown };
};
export type Me = {
  uid: string; name: string; username: string; role: Role; platform: boolean; agency: Agency; agencies: { id: string; name: string; name_ar: string }[];
  can: (p: Perm) => boolean; lang: Lang; t: T; dir: 'rtl' | 'ltr';
  /** work inside this agency: Postgres hides every other agency's rows */
  db: <R>(fn: (d: Db) => Promise<R>) => Promise<R>;
};

export const getLang = cache(async (): Promise<Lang> => {
  const h = await headers(); const open = h.get('x-public')?.match(/^\/(q|t|c|sp|i|p|u|chat)\/(.+?)\/?$/);
  if (!open) return (await cookies()).get('lang')?.value === 'en' ? 'en' : 'ar';
  const asked = h.get('x-lang'); if (asked === 'en' || asked === 'ar') return asked;
  const own = open[1] === 'chat' ? null : await forPublic((d) => d.val<string | null>('select travel.public_lang($1, $2)', [open[1], decodeURIComponent(open[2])])).catch(() => null);
  return own === 'en' ? 'en' : own === 'ar' ? 'ar' : /^\s*en/i.test(h.get('accept-language') ?? '') ? 'en' : 'ar';
});
export async function getT() { const lang = await getLang(); return { lang, t: translator(lang), dir: dirOf(lang) }; }

export type Account = { session: Session; id: string; name: string; username: string; mustChange: boolean };
// The cookie says who signed in; the database says whether that still holds: the account is active,
// and its password has not been changed or reset since (pw_version).
export const account = cache(async (): Promise<Account | null> => {
  const s = await verify((await cookies()).get(COOKIE)?.value);
  if (!s) return null;
  const u = await asSystem((d) => d.one<{ name: string; username: string; pw_version: number; must_change_password: boolean }>(
    'select name, username, pw_version, must_change_password from travel.users where id = $1 and active', [s.uid]));
  if (!u || u.pw_version !== s.pwv) return null;
  if (s.mc && !u.must_change_password) return null;   // a one-time sign-in only counts while the password is still to be chosen
  return { session: s, id: s.uid, name: u.name || u.username, username: u.username, mustChange: u.must_change_password };
});

const load = cache(async (): Promise<Me | null> => {
  const a = await account();
  if (!a || a.session.mc) return null;
  const lang = await getLang();
  const r = await asSystem((d) => d.one<{ role: Role; platform: boolean; agency: Agency; agencies: Me['agencies'] }>(
    `select m.role, u.is_platform_admin as platform, to_jsonb(g) as agency,
            (select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'name_ar', x.name_ar) order by x.name) from travel.agency_members y join travel.agencies x on x.id = y.agency_id where y.user_id = u.id and y.active and x.status <> 'closed') as agencies
       from travel.users u join travel.agency_members m on m.user_id = u.id and m.active join travel.agencies g on g.id = m.agency_id and g.status <> 'closed'
      where u.id = $1 order by (g.id::text = $2) desc, m.created_at limit 1`, [a.id, a.session.aid]));
  if (!r) return null;
  const over = r.agency.profile?.permissions;
  return { uid: a.id, name: a.name, username: a.username, role: r.role, platform: r.platform, agency: r.agency, agencies: r.agencies, lang, t: translator(lang), dir: dirOf(lang),
           can: (p) => allowed(r.role, p, over), db: (fn) => forAgency(r.agency.id, fn) };
});

/** A page: the person, their agency, their language. Sends them to sign in, or away from what they may not open. */
export async function me(perm?: Perm): Promise<Me> {
  const u = await load();
  if (!u) { const a = await account(); redirect(a?.session.mc ? '/set-password' : a ? '/no-agency' : '/login'); }
  if (perm && !u.can(perm)) redirect('/?no=' + perm);
  return u;
}
export const meOrNull = load;
