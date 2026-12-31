import { me } from '@/lib/auth';
import { aiOn } from '@/lib/ai';
import { PageHead } from '@/components/ui';
import { Copilot } from '@/components/Copilot';
export const metadata = { title: 'Ask Everwake' };
export const maxDuration = 60;
export default async function Page() {
  const m = await me(); const { t, can } = m; const on = aiOn();
  const rows = await m.db((d) => d.q<{ id: string; preview: string }>(`select id, preview from travel.copilot_actions where user_id = $1 and status = 'proposed' and created_at > now() - interval '1 day' order by created_at desc limit 5`, [m.uid]));
  const pending = rows.flatMap((r) => { try { return [{ id: r.id, ...JSON.parse(r.preview) }]; } catch { return []; } });
  const starters = [t('What needs me today?', 'ما الذي يحتاجني اليوم؟'), ...(can('sales') ? [t('Which requests should I call first, and why?', 'بأي الطلبات أبدأ الاتصال، ولماذا؟')] : []), ...(can('bookings') ? [t('Who travels in the next two weeks and still has papers or money missing?', 'من يسافر خلال أسبوعين وما زال عليه أوراق أو مبالغ؟')] : []), ...(can('catalog') ? [t('Hotels in Istanbul for 2 adults, 5 nights from 1 February, breakfast included', 'فنادق في إسطنبول لشخصين، 5 ليالٍ من 1 فبراير، مع الإفطار')] : []), ...(can('reports') ? [t('How did this month go compared with last month?', 'كيف كان هذا الشهر مقارنة بالشهر الماضي؟')] : [])].slice(0, 5);
  return <><div className="max-w-[780px] mx-auto w-full"><PageHead title={t('Ask Everwake', 'اسأل Everwake')} sub={t('It looks through your agency’s data and prepares the work. Nothing is sent or changed until you confirm it.', 'يبحث في بيانات شركتك ويجهّز العمل. لا يُرسل أو يتغير شيء قبل تأكيدك.')} />{!on && <p className="note mb-5">{t('AI is not connected on this server yet. Everwake adds the key once; everything else works without it.', 'الذكاء الاصطناعي غير موصول بهذا الخادم بعد. تضيف Everwake المفتاح مرة واحدة، وكل شيء آخر يعمل بدونه.')}</p>}</div><Copilot starters={starters} pending={pending} on={on} /></>;
}
