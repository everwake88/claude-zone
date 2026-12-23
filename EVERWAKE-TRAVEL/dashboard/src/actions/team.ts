'use server';
import { action, job, say, audit, type Fields } from '@/lib/action';
import { asSystem, type Db } from '@/lib/db';
import { hashOtp, newOtp, OTP_HOURS, unusableHash, USERNAME } from '@/lib/accounts';
import { DEFAULTS, PERMS, ROLES, type Overrides, type Role } from '@/lib/perms';
import type { Me } from '@/lib/auth';

// Accounts live outside any one agency, so these run on the system connection and check the agency by hand:
// nobody reaches a person who is not in their own agency, a manager cannot touch an owner, and an agency
// never loses its last owner.
type Member = { id: string; username: string; name: string; role: Role; active: boolean; is_platform_admin: boolean; elsewhere: boolean };
const log = (d: Db, m: Me, what: string, entity: string, id: string | null, after: unknown = null) => d.q('insert into travel.audit_log (agency_id, user_id, action, entity, entity_id, after) values ($1, $2, $3, $4, $5, $6)', [m.agency.id, m.uid, what, entity, id, after ? JSON.stringify(after) : null]);
async function member(d: Db, m: Me, id: string | null): Promise<Member> {
  const u = id ? await d.one<Member>(`select u.id, u.username, u.name, y.role, y.active, u.is_platform_admin, exists (select 1 from travel.agency_members z where z.user_id = u.id and z.agency_id <> y.agency_id and z.active) as elsewhere from travel.agency_members y join travel.users u on u.id = y.user_id where y.agency_id = $1 and y.user_id = $2 for update of y`, [m.agency.id, id]) : null;
  if (!u) return say(m.t('This person is not on your team.', 'هذا الشخص ليس في فريقك.')); if (u.role === 'owner' && m.role !== 'owner') say(m.t('Only an owner can change an owner.', 'المالك فقط يمكنه تعديل مالك.')); return u;
}
const roleOf = (f: Fields, m: Me): Role => { const r = f.str('role') as Role; if (!ROLES.includes(r)) say(m.t('Choose a role.', 'اختر الدور.')); if (r === 'owner' && m.role !== 'owner') say(m.t('Only an owner can add another owner.', 'المالك فقط يمكنه إضافة مالك آخر.')); return r; };

export const addMember = job('team', async (f, m) => {
  const name = f.str('name').slice(0, 80), username = f.str('username').toLowerCase(), role = roleOf(f, m); if (!name) say(m.t('Write their name.', 'اكتب الاسم.')); if (!USERNAME.test(username)) say(m.t('The username needs 3 to 40 English letters, digits, dots or dashes.', 'اسم المستخدم من 3 إلى 40 حرفاً إنجليزياً أو أرقام أو نقاط أو شرطات.'));
  const otp = newOtp(), temp = await hashOtp(otp), none = await unusableHash();
  await asSystem(async (d) => {
    if (await d.one('select 1 from travel.users where lower(username) = $1', [username])) say(m.t('This username is taken. Choose another.', 'اسم المستخدم مأخوذ. اختر غيره.'));
    const id = await d.val<string>(`insert into travel.users (username, name, email, phone, password_hash, temp_hash, temp_expires_at, must_change_password, lang) values ($1, $2, $3, $4, $5, $6, now() + make_interval(hours => $7), true, $8) returning id`, [username, name, f.str('email').slice(0, 120), f.str('phone').slice(0, 40), none, temp, OTP_HOURS, m.lang]);
    await d.q('insert into travel.agency_members (agency_id, user_id, role, title, takes_assignments) values ($1, $2, $3, $4, $5)', [m.agency.id, id, role, f.str('title').slice(0, 80), f.bool('takes_assignments')]); await log(d, m, 'create', 'member', id, { username, role });
  });
  return { ok: true, data: { otp, username, name } };
});
export const saveMember = job('team', async (f, m) => {
  const role = roleOf(f, m), active = f.bool('active');
  await asSystem(async (d) => {
    const u = await member(d, m, f.uuid('id')); if (u.id === m.uid && (role !== u.role || !active)) say(m.t('You cannot change your own role or switch yourself off.', 'لا يمكنك تغيير دورك أو إيقاف حسابك.'));
    if (u.role === 'owner' && (role !== 'owner' || !active) && !(await d.val<number>(`select count(*)::int from travel.agency_members where agency_id = $1 and role = 'owner' and active and user_id <> $2`, [m.agency.id, u.id]))) say(m.t('An agency needs at least one owner.', 'لا بد من مالك واحد على الأقل.'));
    await d.q('update travel.agency_members set role = $3, active = $4, title = $5, takes_assignments = $6 where agency_id = $1 and user_id = $2', [m.agency.id, u.id, role, active, f.str('title').slice(0, 80), f.bool('takes_assignments')]);
    // the account itself belongs to this agency alone: only then may the agency edit the person's details
    if (!u.elsewhere && !u.is_platform_admin && f.str('name')) await d.q('update travel.users set name = $2, email = $3, phone = $4 where id = $1', [u.id, f.str('name').slice(0, 80), f.str('email').slice(0, 120), f.str('phone').slice(0, 40)]);
    if (!active) await d.q('update travel.leads set assigned_to = null where agency_id = $1 and assigned_to = $2 and stage not in (\'won\', \'lost\')', [m.agency.id, u.id]);
    if (role !== u.role || active !== u.active) await log(d, m, active ? 'edit' : 'off', 'member', u.id, { role, active });
  });
  return m.t('Saved', 'تم الحفظ');
});
export const resetMember = job('team', async (f, m) => {
  const otp = newOtp(), temp = await hashOtp(otp), none = await unusableHash();
  const u = await asSystem(async (d) => { const u = await member(d, m, f.uuid('id')); if (u.id === m.uid) say(m.t('Change your own password on your account page.', 'غيّر كلمة مرورك من صفحة حسابك.')); if ((u.elsewhere || u.is_platform_admin) && !m.platform) say(m.t('This person also works in another agency. Ask Everwake to reset their password.', 'هذا الشخص يعمل في شركة أخرى أيضاً. اطلب من Everwake إعادة التعيين.'));
    await d.q(`update travel.users set password_hash = $2, temp_hash = $3, temp_expires_at = now() + make_interval(hours => $4), must_change_password = true, reset_requested_at = null, pw_version = pw_version + 1 where id = $1`, [u.id, none, temp, OTP_HOURS]); await log(d, m, 'reset_password', 'member', u.id); return u; });
  return { ok: true, data: { otp, username: u.username, name: u.name } };
});
export const savePerms = action('team', async (d, f, m) => {
  if (m.role !== 'owner') say(m.t('Only an owner can change what a role may do.', 'المالك فقط يمكنه تغيير صلاحيات الأدوار.')); const on = new Set(f.all('p')); const out: Overrides = {};
  for (const r of ROLES) { if (r === 'owner') continue; for (const p of PERMS) { const v = on.has(`${r}:${p}`); if (v !== DEFAULTS[r].includes(p)) (out[r] ??= {})[p] = v; } }
  await d.q(`update travel.agencies set profile = case when $2::jsonb = '{}' then profile - 'permissions' else jsonb_set(profile, '{permissions}', $2::jsonb) end, updated_at = now() where id = $1`, [m.agency.id, JSON.stringify(out)]); await audit(d, m, 'edit', 'permissions', m.agency.id, out); return m.t('Saved. It applies on their next click.', 'تم الحفظ. تُطبق من نقرتهم التالية.');
});
export const saveMe = job(null, async (f, m) => { if (!f.str('name')) say(m.t('Write your name.', 'اكتب اسمك.')); await asSystem((d) => d.q('update travel.users set name = $2, email = $3, phone = $4 where id = $1', [m.uid, f.str('name').slice(0, 80), f.str('email').slice(0, 120), f.str('phone').slice(0, 40)])); return m.t('Saved', 'تم الحفظ'); });

// ---- the platform: only Everwake's own people -------------------------------------------------------------------------------
const boss = (m: Me) => { if (!m.platform) say(m.t('Only Everwake can do this.', 'هذا متاح لفريق Everwake فقط.')); };
const http = (v: string) => { try { const u = new URL(v); return /^https?:$/.test(u.protocol) ? v.replace(/\/+$/, '') : ''; } catch { return ''; } };
export const openAgency = job(null, async (f, m) => {
  boss(m); const username = f.str('username').toLowerCase(), owner = f.str('owner').slice(0, 80); if (!f.str('name')) say(m.t('Write the agency’s name.', 'اكتب اسم الشركة.')); if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(f.str('slug').toLowerCase())) say(m.t('The short name needs 3 to 40 English letters, digits or dashes.', 'الاسم المختصر من 3 إلى 40 حرفاً إنجليزياً أو أرقام أو شرطات.')); if (!owner || !USERNAME.test(username)) say(m.t('Write the owner’s name and a username of 3 to 40 English letters.', 'اكتب اسم المالك واسم مستخدم من 3 إلى 40 حرفاً إنجليزياً.'));
  const otp = newOtp(), temp = await hashOtp(otp), none = await unusableHash();
  await asSystem(async (d) => {
    if (await d.one('select 1 from travel.agencies where slug = $1', [f.str('slug').toLowerCase()])) say(m.t('Another agency has this short name.', 'شركة أخرى تستخدم هذا الاسم المختصر.')); if (await d.one('select 1 from travel.users where lower(username) = $1', [username])) say(m.t('This username is taken. Choose another.', 'اسم المستخدم مأخوذ. اختر غيره.'));
    const a = await d.val<string>('select travel.open_agency($1)', [JSON.stringify({ name: f.str('name'), name_ar: f.str('name_ar'), slug: f.str('slug').toLowerCase(), kind: f.str('kind'), currency: f.str('currency'), timezone: f.str('timezone') })]);
    const u = await d.val<string>(`insert into travel.users (username, name, password_hash, temp_hash, temp_expires_at, must_change_password) values ($1, $2, $3, $4, now() + make_interval(hours => $5), true) returning id`, [username, owner, none, temp, OTP_HOURS]);
    await d.q(`insert into travel.agency_members (agency_id, user_id, role) values ($1, $2, 'owner')`, [a, u]); await d.q(`insert into travel.audit_log (agency_id, user_id, action, entity, entity_id) values ($1, $2, 'create', 'agency', $1::uuid::text)`, [a, m.uid]);
  });
  return { ok: true, data: { otp, username, name: owner } };
});
export const setAgency = job(null, async (f, m) => { boss(m); const id = f.uuid('id'), status = f.str('status'); if (!['onboarding', 'live', 'paused', 'closed'].includes(status)) say('status'); if (id === m.agency.id && status === 'closed') say(m.t('You are working inside this agency. Switch to another first.', 'أنت تعمل داخل هذه الشركة. انتقل إلى غيرها أولاً.')); await asSystem(async (d) => { await d.q('update travel.agencies set status = $2, ai_budget_usd = $3, updated_at = now() where id = $1', [id, status, Math.max(0, f.num('ai_budget_usd') ?? 0)]); await d.q(`insert into travel.audit_log (agency_id, user_id, action, entity, entity_id, after) values ($1, $2, 'edit', 'agency', $1::uuid::text, $3)`, [id, m.uid, JSON.stringify({ status })]); }); return m.t('Saved', 'تم الحفظ'); });
/** stepping into a client's agency to help is a membership like any other: they see it on their team page and in their log */
export const joinAgency = job(null, async (f, m) => { boss(m); const id = f.uuid('id'); await asSystem(async (d) => { const leave = f.str('do') === 'leave'; if (leave) await d.q('update travel.agency_members set active = false where agency_id = $1 and user_id = $2', [id, m.uid]); else await d.q(`insert into travel.agency_members (agency_id, user_id, role, title, takes_assignments) values ($1, $2, 'manager', 'Everwake support', false) on conflict (agency_id, user_id) do update set active = true`, [id, m.uid]); await d.q(`insert into travel.audit_log (agency_id, user_id, action, entity, entity_id) values ($1, $2, $3, 'member', $2::uuid::text)`, [id, m.uid, leave ? 'left' : 'joined']); }); return f.str('do') === 'leave' ? m.t('You left this agency', 'غادرت هذه الشركة') : m.t('You can open it from the agency menu', 'يمكنك فتحها من قائمة الشركات'); });
export const savePlatform = job(null, async (f, m) => {
  boss(m); if (f.str('do') === 'secret') { const s = await asSystem((d) => d.val<string>(`update travel.platform set engine_secret = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') returning engine_secret`)); return { ok: true, data: s }; }
  const a = http(f.str('dashboard_url')), n = f.str('n8n_url') ? http(f.str('n8n_url')) : ''; if (!a || (f.str('n8n_url') && !n)) say(m.t('Write full addresses that start with https://', 'اكتب العناوين كاملة تبدأ بـ https://')); await asSystem((d) => d.q('update travel.platform set dashboard_url = $1, n8n_url = $2', [a, n])); return m.t('Saved', 'تم الحفظ');
});
