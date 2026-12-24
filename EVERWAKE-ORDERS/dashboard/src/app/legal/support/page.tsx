import type { Metadata } from 'next';
import { Contact, Legal, type LegalText } from '@/components/eat/Legal';
import { serverLang } from '@/lib/i18n-server';

export const dynamic = 'force-dynamic';

const TEXT: Record<'ar' | 'en', LegalText> = {
  en: {
    title: 'Help with an order', updated: 'For customers ordering through Everwake',
    intro: 'The restaurant makes and delivers your order, so it is the quickest to help with one. We help when the page itself doesn’t work.',
    parts: [
      { h: 'My order is late, wrong or needs a change', p: ['Open the order’s page and message the restaurant from it. If you closed the page, open it again from your browser’s history. If an assistant gave you the link, that link opens the order again on the same phone.'] },
      { h: 'I paid and see no order', p: ['The page confirms a card payment by itself, usually within a minute. Keep it open. If nothing changes after five minutes, send us the restaurant’s name, the time and the amount. Never send your card number.'] },
      { h: 'I ordered through an AI assistant', p: ['An assistant only fills the cart. If you didn’t finish on the restaurant’s page, nothing was ordered and nothing was charged. Ask the assistant for a new checkout, or order on the restaurant’s page directly.'] },
      { h: 'Your details', p: ['To see or delete the details a restaurant holds about you, write to us with the phone number you ordered with.'] }
    ]
  },
  ar: {
    title: 'مساعدة في طلب', updated: 'لكل حد بيطلب عن طريق Everwake',
    intro: 'المطعم هو اللي بيجهز طلبك ويوصله، فهو أسرع حد يساعدك فيه. إحنا بنساعدك لو الصفحة نفسها فيها مشكلة.',
    parts: [
      { h: 'طلبي اتأخر أو فيه غلط أو عايز أعدله', p: ['افتح صفحة الطلب وكلم المطعم منها. لو قفلتها، افتحها تاني من سجل المتصفح. ولو مساعد ذكي بعتلك اللينك، نفس اللينك بيفتح الطلب تاني من نفس الموبايل.'] },
      { h: 'دفعت ومش شايف الطلب', p: ['الصفحة بتأكد دفع الكارت لوحدها، غالباً في أقل من دقيقة. سيبها مفتوحة. لو عدّى خمس دقايق ومفيش حاجة اتغيرت، ابعتلنا اسم المطعم والوقت والمبلغ. متبعتش رقم الكارت أبداً.'] },
      { h: 'طلبت عن طريق مساعد ذكي', p: ['المساعد بيجهز الطلب بس. لو مكملتش على صفحة المطعم يبقى مفيش حاجة اتطلبت ولا اتدفعت. اطلب من المساعد لينك جديد، أو اطلب من صفحة المطعم على طول.'] },
      { h: 'بياناتك', p: ['عشان تشوف أو تمسح البيانات اللي عند مطعم عنك، ابعتلنا من رقم الموبايل اللي طلبت بيه.'] }
    ]
  }
};

export async function generateMetadata(): Promise<Metadata> {
  return (await serverLang()) === 'en' ? { title: 'Help with an order | Everwake', description: TEXT.en.intro } : { title: 'مساعدة في طلب | Everwake', description: TEXT.ar.intro };
}
export default async function Support() {
  const lang = await serverLang();
  return <Legal text={TEXT[lang]} lang={lang} contact={<Contact lang={lang} />} />;
}
