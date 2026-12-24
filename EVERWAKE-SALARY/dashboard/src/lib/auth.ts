import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE, verify, type Session } from './session';
import { one } from './db';
import { translator, type Lang } from './i18n';

// The cookie says who signed in; the database says whether that still holds: the account is active,
// and its password has not been changed or reset since (pw_version). Name and role come fresh from it.
export async function currentUser(): Promise<Session | null> {
  const s = await verify((await cookies()).get(COOKIE)?.value);
  if (!s) return null;
  const u = await one<{ name: string; username: string; role: 'admin' | 'hr'; pw_version: number; must_change_password: boolean }>(
    'select name, username, role, pw_version, must_change_password from salary.hr_users where id = $1 and active', [s.uid]);
  if (!u || u.pw_version !== s.pwv) return null;
  // a one-time sign-in only counts while the account still has to choose its password
  if (s.mc && !u.must_change_password) return null;
  return { ...s, name: u.name, login: u.username, role: u.role };
}
// a full sign-in; someone who signed in with a one-time password is sent to choose theirs first
export async function requireUser(): Promise<Session> {
  const u = await currentUser();
  if (!u) redirect('/login');
  if (u.mc) redirect('/set-password');
  return u;
}
export async function getLang(): Promise<Lang> {
  return (await cookies()).get('lang')?.value === 'en' ? 'en' : 'ar';
}
export async function getT() {
  const lang = await getLang();
  return { lang, t: translator(lang), dir: lang === 'ar' ? 'rtl' as const : 'ltr' as const };
}
