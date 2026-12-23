import 'server-only';
import { revalidatePath } from 'next/cache';
import { isRedirectError } from 'next/dist/client/components/redirect-error';
import { meOrNull, type Me } from './auth';
import type { Db } from './db';
import type { Perm } from './perms';
import { AiError, aiWords } from './ai';

export type FormState = { ok?: boolean; error?: string; message?: string; go?: string; data?: unknown } | null;
/** words for the person: thrown anywhere in an action, shown under the form, and nothing is saved */
export class Say extends Error {}
export const say = (words: string): never => { throw new Say(words); };

export class Fields {
  constructor(private fd: FormData) {}
  str(k: string) { return String(this.fd.get(k) ?? '').trim(); }
  opt(k: string) { return this.str(k) || null; }
  bool(k: string) { const v = this.fd.get(k); return v === 'on' || v === 'true' || v === '1'; }
  num(k: string): number | null { const v = this.str(k).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/[,\s٬]/g, '').replace('٫', '.'); if (v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
  int(k: string, d: number) { const n = this.num(k); return n == null ? d : Math.round(n); }
  date(k: string) { const v = this.str(k); return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; }
  uuid(k: string) { const v = this.str(k); return /^[0-9a-f-]{36}$/i.test(v) ? v : null; }
  list(k: string) { return this.str(k).split(/[,،\n]/).map((s) => s.trim()).filter(Boolean); }
  lines(k: string) { return this.str(k).split('\n').map((s) => s.trim()).filter(Boolean); }
  all(k: string) { return this.fd.getAll(k).map(String); }
  json<T>(k: string, d: T): T { try { return JSON.parse(this.str(k)) as T; } catch { return d; } }
  files(k: string) { return this.fd.getAll(k).filter((f): f is File => f instanceof File && f.size > 0); }
  file(k: string) { const f = this.fd.get(k); return f instanceof File && f.size > 0 ? f : null; }
}

function words(e: unknown, m: Me): FormState {
  if (isRedirectError(e)) throw e;
  if (e instanceof Say) return { error: e.message };
  if (e instanceof AiError) return { error: aiWords(e, m.t) };
  const code = (e as { code?: string }).code;
  if (code === '23505') return { error: m.t('That already exists.', 'هذا موجود بالفعل.') };
  if (code === '23503') return { error: m.t('It is used somewhere else, so it cannot be removed. Switch it off instead.', 'مستخدم في مكان آخر فلا يمكن حذفه. أوقفه بدلاً من ذلك.') };
  if (code === '23514' || code === '22P02') return { error: m.t('One of the values is not allowed. Check the form.', 'إحدى القيم غير مقبولة. راجع النموذج.') };
  console.error(e);
  return { error: m.t('That did not work. Nothing was saved. Try again.', 'لم يتم الأمر ولم يُحفظ شيء. حاول مرة أخرى.') };
}
async function who(perm: Perm | null): Promise<Me | { error: string; go?: string }> {
  const m = await meOrNull();
  if (!m) return { error: 'Please sign in again · سجّل الدخول من جديد', go: '/login' };
  if ((perm && !m.can(perm)) || (m.role === 'viewer' && perm !== null)) return { error: m.t('Your role does not allow this.', 'صلاحياتك لا تسمح بهذا.') };
  return m;
}
const done = (r: FormState | string | void): FormState => (typeof r === 'string' ? { ok: true, message: r } : { ok: true, ...(r ?? {}) });
/** the same, for work that waits on something slow (the AI, another system): it opens its own short transactions with m.db */
export function job(perm: Perm | null, work: (f: Fields, m: Me) => Promise<FormState | string | void>) {
  return async (_: FormState, fd: FormData): Promise<FormState> => {
    const m = await who(perm); if ('error' in m) return m;
    try { const r = done(await work(new Fields(fd), m)); revalidatePath('/', 'layout'); return r; } catch (e) { return words(e, m); }
  };
}
type Work = (d: Db, f: Fields, m: Me) => Promise<FormState | string | void>;
// One shape for every button and form: signed in, allowed, one transaction, words back.
// Returning a string is the message; throwing Say() undoes everything and shows the words.
export function action(perm: Perm | null, work: Work) {
  return async (_: FormState, fd: FormData): Promise<FormState> => {
    const m = await who(perm); if ('error' in m) return m;
    try { const r = done(await m.db((d) => work(d, new Fields(fd), m))); revalidatePath('/', 'layout'); return r; } catch (e) { return words(e, m); }
  };
}
export async function audit(d: Db, m: Me, what: string, entity: string, id: string | number | null, after?: unknown, before?: unknown) {
  await d.q('insert into travel.audit_log (agency_id, user_id, action, entity, entity_id, before, after) values ($1, $2, $3, $4, $5, $6, $7)',
    [m.agency.id, m.uid, what, entity, id == null ? null : String(id), before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after)]);
}
