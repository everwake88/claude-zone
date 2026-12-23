import 'server-only';
import { say, type Fields } from './action';
import type { Db } from './db';
import type { T } from './i18n';
/** opens an agency from the form's fields and answers its id; says what is wrong in the reader's language */
export async function newAgency(d: Db, f: Fields, t: T): Promise<string> {
  const slug = f.str('slug').toLowerCase(); if (!f.str('name')) say(t('Write the agency’s name.', 'اكتب اسم الشركة.'));
  if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) say(t('The short name needs 3 to 40 English letters, digits or dashes.', 'الاسم المختصر من 3 إلى 40 حرفاً إنجليزياً أو أرقام أو شرطات.'));
  if (await d.one('select 1 from travel.agencies where slug = $1', [slug])) say(t('Another agency has this short name.', 'شركة أخرى تستخدم هذا الاسم المختصر.'));
  return d.val<string>('select travel.open_agency($1)', [JSON.stringify({ name: f.str('name'), name_ar: f.str('name_ar'), slug, kind: f.str('kind'), currency: f.str('currency'), timezone: f.str('timezone') })]);
}
