'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import bcrypt from 'bcryptjs';
import { asSystem } from '@/lib/db';
import { COOKIE, MAX_AGE, SET_PASSWORD_AGE, sign, type Session } from '@/lib/session';
import { account, getT, me } from '@/lib/auth';
import { normalizeOtp, PASSWORD_MIN } from '@/lib/accounts';
import { Fields, Say, type FormState } from '@/lib/action';
import { newAgency } from '@/lib/agencies';

// compared against when the name has no account, so a wrong name takes as long as a wrong password
const NO_ACCOUNT_HASH = bcrypt.hashSync('no account', 10);
const str = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const inside = (p: string) => (p.startsWith('/') && !p.startsWith('//') && !p.includes('\\') ? p : '/');

async function start(s: Session) {
  (await cookies()).set(COOKIE, await sign(s), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: s.mc ? SET_PASSWORD_AGE : MAX_AGE });
}
// Ten wrong passwords in fifteen minutes lock that name for the rest of the quarter hour (per server instance).
const misses = new Map<string, { n: number; until: number }>();
function blocked(name: string) { const m = misses.get(name); if (!m) return false; if (m.until < Date.now()) { misses.delete(name); return false; } return m.n >= 10; }
function miss(name: string) { const m = misses.get(name); if (misses.size > 5000) misses.clear(); misses.set(name, { n: (m?.n ?? 0) + 1, until: Date.now() + 15 * 60_000 }); }

export async function login(_: FormState, fd: FormData): Promise<FormState> {
  const { t } = await getT();
  const name = str(fd, 'username').toLowerCase(), typed = String(fd.get('password') ?? '');
  const wrong = { error: t('The username or password is not right.', 'اسم المستخدم أو كلمة المرور غير صحيحة.') };
  if (blocked(name)) return { error: t('Too many wrong tries. Wait 15 minutes, or ask your manager for a one-time password.', 'محاولات كثيرة خاطئة. انتظر 15 دقيقة أو اطلب من مديرك كلمة مرور مؤقتة.') };
  const u = await asSystem((d) => d.one<{ id: string; password_hash: string; temp_hash: string | null; temp_ok: boolean; must_change_password: boolean; pw_version: number; aid: string | null }>(
    `select id, password_hash, temp_hash, temp_expires_at > now() as temp_ok, must_change_password, pw_version,
            (select m.agency_id from travel.agency_members m join travel.agencies g on g.id = m.agency_id where m.user_id = u.id and m.active and g.status <> 'closed' order by m.created_at limit 1) as aid
       from travel.users u where lower(username) = $1 and active`, [name]));
  // the same work whether or not the account exists or has a one-time password, so the answer time says nothing
  const byPassword = await bcrypt.compare(typed, u?.password_hash?.startsWith('$2') ? u.password_hash : NO_ACCOUNT_HASH);
  const byOtp = await bcrypt.compare(normalizeOtp(typed), u?.temp_hash ?? NO_ACCOUNT_HASH);
  if (!u) { miss(name); return wrong; }
  if (byOtp && u.temp_hash && u.temp_ok) {
    // used once: it stops working now, and the next step is choosing their own password
    const r = await asSystem((d) => d.one<{ pw_version: number }>(
      `update travel.users set temp_hash = null, temp_expires_at = null, must_change_password = true, last_login_at = now() where id = $1 and temp_hash = $2 returning pw_version`, [u.id, u.temp_hash]));
    if (!r) return wrong;
    await start({ uid: u.id, aid: u.aid ?? '', pwv: r.pw_version, mc: true });
    redirect('/set-password');
  }
  if (!byPassword || !u.password_hash.startsWith('$2') || u.must_change_password) { miss(name); return wrong; }
  misses.delete(name);
  await asSystem((d) => d.q('update travel.users set last_login_at = now() where id = $1', [u.id]));
  await start({ uid: u.id, aid: u.aid ?? '', pwv: u.pw_version, mc: false });
  redirect(inside(str(fd, 'next')));
}
// after a one-time sign-in: their own password, which nobody else has seen
export async function setOwnPassword(_: FormState, fd: FormData): Promise<FormState> {
  const { t } = await getT();
  const a = await account();
  if (!a) return { error: t('This sign-in has expired. Ask for a new one-time password.', 'انتهت صلاحية الدخول. اطلب كلمة مرور مؤقتة جديدة.') };
  const pw = String(fd.get('password') ?? ''), again = String(fd.get('again') ?? '');
  if (pw.length < PASSWORD_MIN) return { error: t('Use at least 10 characters.', 'استخدم 10 أحرف على الأقل.') };
  if (pw !== again) return { error: t('The two passwords are different.', 'كلمتا المرور غير متطابقتين.') };
  const r = await asSystem(async (d) => d.one<{ pw_version: number }>(
    `update travel.users set password_hash = $2, must_change_password = false, temp_hash = null, temp_expires_at = null, reset_requested_at = null, pw_version = pw_version + 1 where id = $1 and active returning pw_version`, [a.id, await bcrypt.hash(pw, 10)]));
  if (!r) return { error: t('This account is switched off.', 'هذا الحساب موقوف.') };
  await start({ ...a.session, pwv: r.pw_version, mc: false });
  redirect('/');
}
export async function changePassword(_: FormState, fd: FormData): Promise<FormState> {
  const { t } = await getT(); const a = await account(); if (!a || a.session.mc) return { error: t('Please sign in again.', 'سجّل الدخول من جديد.') };
  const h = await asSystem((d) => d.val<string>('select password_hash from travel.users where id = $1', [a.id]));
  if (!(await bcrypt.compare(String(fd.get('current') ?? ''), h))) return { error: t('Your current password is not right.', 'كلمة المرور الحالية غير صحيحة.') };
  const r = await setNew(a.id, String(fd.get('password') ?? ''), String(fd.get('again') ?? ''), t); if ('error' in r) return r;
  await start({ ...a.session, pwv: r.v, mc: false });
  return { ok: true, message: t('Password changed. Other devices are signed out.', 'تم تغيير كلمة المرور وتسجيل الخروج من الأجهزة الأخرى.') };
}
async function setNew(id: string, pw: string, again: string, t: (e: string, a: string) => string): Promise<{ error: string } | { v: number }> {
  if (pw.length < PASSWORD_MIN) return { error: t('Use at least 10 characters.', 'استخدم 10 أحرف على الأقل.') };
  if (pw !== again) return { error: t('The two passwords are different.', 'كلمتا المرور غير متطابقتين.') };
  const hash = await bcrypt.hash(pw, 10);
  return { v: await asSystem((d) => d.val<number>('update travel.users set password_hash = $2, pw_version = pw_version + 1 where id = $1 returning pw_version', [id, hash])) };
}
// "I forgot my password": the managers see it on the Permissions page. The answer is the same whether or not the name exists.
export async function requestReset(_: FormState, fd: FormData): Promise<FormState> {
  const { t } = await getT(); const name = str(fd, 'username').toLowerCase();
  if (name) await asSystem((d) => d.q(`update travel.users set reset_requested_at = now() where lower(username) = $1 and active and (reset_requested_at is null or reset_requested_at < now() - interval '10 minutes')`, [name]));
  return { ok: true, data: t('Your manager can see your request now. They will give you a one-time password.', 'وصل طلبك إلى مديرك، وسيعطيك كلمة مرور مؤقتة.') };
}
export async function logout() { (await cookies()).delete(COOKIE); redirect('/login'); }
export async function setLanguage(fd: FormData) {
  (await cookies()).set('lang', str(fd, 'lang') === 'en' ? 'en' : 'ar', { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' });
  redirect(inside(str(fd, 'back')));
}
export async function switchAgency(fd: FormData) {
  const m = await me(); const a = await account(); const id = str(fd, 'agency');
  if (a && m.agencies.some((x) => x.id === id)) await start({ ...a.session, aid: id });
  redirect('/');
}
// ---- Everwake's own account before it is in any agency: the very first sign-in on an empty system, or after leaving the last one
async function platformAccount() { const a = await account(); return a && !a.mustChange && await asSystem((d) => d.val<boolean>('select is_platform_admin from travel.users where id = $1 and active', [a.id])) ? a : null; }
export async function openFirstAgency(_: FormState, fd: FormData): Promise<FormState> {
  const { t } = await getT(); const a = await platformAccount(); if (!a) return { error: t('Only Everwake can do this.', 'هذا متاح لفريق Everwake فقط.') }; let id: string;
  try { id = await asSystem(async (d) => { const x = await newAgency(d, new Fields(fd), t); await d.q(`insert into travel.agency_members (agency_id, user_id, role) values ($1, $2, 'owner')`, [x, a.id]); await d.q(`insert into travel.audit_log (agency_id, user_id, action, entity, entity_id) values ($1, $2, 'create', 'agency', $1::uuid::text)`, [x, a.id]); return x; }); } catch (e) { if (e instanceof Say) return { error: e.message }; throw e; }
  await start({ ...a.session, aid: id }); redirect('/platform');
}
export async function enterAgency(fd: FormData) {
  const a = await platformAccount(), id = str(fd, 'agency'); if (!a || !/^[0-9a-f-]{36}$/.test(id)) redirect('/no-agency');
  const ok = await asSystem(async (d) => { if (!await d.one(`select 1 from travel.agencies where id = $1 and status <> 'closed'`, [id])) return false; await d.q(`insert into travel.agency_members (agency_id, user_id, role, title, takes_assignments) values ($1, $2, 'manager', 'Everwake support', false) on conflict (agency_id, user_id) do update set active = true`, [id, a!.id]); await d.q(`insert into travel.audit_log (agency_id, user_id, action, entity, entity_id) values ($1, $2, 'joined', 'member', $2::uuid::text)`, [id, a!.id]); return true; });
  if (!ok) redirect('/no-agency'); await start({ ...a!.session, aid: id }); redirect('/');
}
