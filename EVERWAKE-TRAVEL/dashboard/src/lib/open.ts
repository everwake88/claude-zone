import 'server-only';
import { headers } from 'next/headers';
import { isRedirectError } from 'next/dist/client/components/redirect-error';
import { getT } from './auth';
import { AiError, aiWords } from './ai';
import { Fields, Say, say, type FormState } from './action';
import { allow, ipOf } from './limit';
import type { Lang, T } from './i18n';
export { say };
/** a form on a page opened by its link: no account; the link's own token is what gives the right to do it */
export const openAction = (name: string, fn: (f: Fields, x: { t: T; lang: Lang; ip: string }) => Promise<FormState | string>, max = 20) => async (_: FormState, fd: FormData): Promise<FormState> => {
  const { t, lang } = await getT(); const ip = ipOf(await headers());
  if (!allow(`${name}:${ip}`, max, 600)) return { error: t('Too many tries. Wait a few minutes.', 'محاولات كثيرة. انتظر بضع دقائق.') };
  try { const r = await fn(new Fields(fd), { t, lang, ip }); return typeof r === 'string' ? { ok: true, message: r } : r; }
  catch (e) { if (isRedirectError(e)) throw e; if (e instanceof Say) return { error: e.message }; if (e instanceof AiError) return { error: aiWords(e, t) }; console.error(e); return { error: t('That did not work. Try again, or call the agency.', 'لم يتم الأمر. حاول مرة أخرى أو اتصل بالشركة.') }; }
};
