import 'server-only';
import type { Db } from './db';
import type { T } from './i18n';
import type { Pick } from '@/components/catalog/forms';
/** the short lists every catalog form offers */
export const lists = async (d: Db, t: T) => {
  const ar = t('en', 'ar') === 'ar';
  return { suppliers: await d.q<Pick>('select id, name from travel.suppliers where active order by name'), places: await d.q<Pick>(`select id, ${ar ? `coalesce(nullif(name_ar, ''), name)` : 'name'} as name from travel.destinations where active order by 2`) };
};
export const nameOf = (r: { name: string; name_ar?: string | null }, ar: boolean) => (ar && r.name_ar ? r.name_ar : r.name);
/** the pages of the catalog that are one screen with a different filter */
export const SECTIONS = {
  transport: { kinds: ['transfer'], title: ['Transportation', 'الانتقالات'], one: ['Add a transfer', 'أضف انتقالاً'], empty: ['Add airport transfers, vans, buses and boats, each with its supplier and cost. The agent then adds them to offers by itself.', 'أضف انتقالات المطار والسيارات والأتوبيسات واللانشات بموردها وتكلفتها، ليضيفها المساعد إلى العروض بنفسه.'] },
  dining: { kinds: ['meal'], title: ['Meals and dining', 'الوجبات والمطاعم'], one: ['Add a meal', 'أضف وجبة'], empty: ['Add dinners, restaurants and group meals. Mark which diets are confirmed: only those are ever promised.', 'أضف العشاء والمطاعم ووجبات المجموعات، وحدد الأنظمة الغذائية المؤكدة: لا يُوعد العميل بغيرها.'] },
  tours: { kinds: ['activity'], title: ['Tours and activities', 'الجولات والأنشطة'], one: ['Add a tour', 'أضف جولة'], empty: ['Add tours, tickets and experiences with their length, youngest age and meeting point.', 'أضف الجولات والتذاكر والتجارب بمدتها وأقل عمر ونقطة اللقاء.'] },
  extras: { kinds: ['visa', 'insurance', 'extra'], title: ['Visas and extras', 'التأشيرات والإضافات'], one: ['Add one', 'أضف'], empty: ['Add visas, travel insurance, SIM cards and decorations.', 'أضف التأشيرات والتأمين وشرائح الاتصال والديكورات.'] }
} as const satisfies Record<string, { kinds: string[]; title: [string, string]; one: [string, string]; empty: [string, string] }>;
export type Section = keyof typeof SECTIONS;
