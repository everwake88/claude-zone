import type { Metadata } from 'next';
import { Contact, Legal, type LegalText } from '@/components/eat/Legal';
import { serverLang } from '@/lib/i18n-server';

export const dynamic = 'force-dynamic';

const TEXT: Record<'ar' | 'en', LegalText> = {
  en: {
    title: 'Terms of use', updated: 'Last updated 24 December 2026',
    intro: 'These terms cover ordering from a restaurant through Everwake: its online page, its QR menu, or an AI assistant that opens a cart for you.',
    parts: [
      { h: 'Who you are buying from', p: ['You buy from the restaurant. It sets the menu, the prices, the delivery areas and fees, prepares the food and delivers it or hands it to you. Everwake provides the ordering page and passes your order on.'] },
      { h: 'Your order', p: [[
        'The price you pay is the one on the restaurant’s page when you place the order. A price an assistant told you earlier may have changed since.',
        'Some restaurants ask you to confirm a cash order with one WhatsApp message. Until you do, it is not sent to the kitchen, and after 30 minutes it lapses.',
        'The restaurant can decline an order, for example when a dish has run out or the branch is too busy. If you already paid by card, it refunds you.',
        'Times shown are estimates.'] ] },
      { h: 'Ordering through an AI assistant', p: ['An assistant can search, read menus and fill a cart, but it cannot place or pay for an order on Everwake. You check the cart and complete it yourself. Assistants make mistakes, so check the dishes, choices and allergy notes on the restaurant’s page before you order.'] },
      { h: 'Allergies', p: ['Dish descriptions come from the restaurant. If you have an allergy, call the branch before you order.'] },
      { h: 'Changes, cancellations and refunds', p: ['Contact the restaurant from the order’s page. Refunds of card payments are made by the restaurant to the same card and take the time your bank takes.'] },
      { h: 'Fair use', p: ['Give real details, and don’t place orders you don’t intend to receive. We or the restaurant may stop taking orders from a number that does.'] },
      { h: 'Our responsibility', p: ['We keep the ordering pages working and pass your order on correctly. The food, its delivery and its quality are the restaurant’s responsibility. Nothing here takes away rights that consumer law gives you.'] }
    ]
  },
  ar: {
    title: 'شروط الاستخدام', updated: 'آخر تحديث 24 ديسمبر 2026',
    intro: 'الشروط دي للطلب من مطعم عن طريق Everwake: من صفحته الأونلاين، أو منيو الـ QR، أو مساعد ذكي بيجهزلك الطلب.',
    parts: [
      { h: 'إنت بتشتري من مين', p: ['إنت بتشتري من المطعم. هو اللي بيحدد المنيو والأسعار ومناطق التوصيل وسعره، وبيجهز الأكل ويوصله أو يسلمهولك. Everwake بتقدم صفحة الطلب وبتوصّل طلبك للمطعم.'] },
      { h: 'طلبك', p: [[
        'السعر اللي بتدفعه هو اللي على صفحة المطعم وقت ما تأكد الطلب. السعر اللي المساعد قالهولك قبل كده ممكن يكون اتغير.',
        'فيه مطاعم بتطلب منك تأكد الطلب الكاش برسالة واتساب واحدة. لحد ما تبعتها الطلب مش بيروح للمطبخ، وبعد 30 دقيقة بيتلغى.',
        'المطعم ممكن يعتذر عن طلب، مثلاً لو صنف خلص أو الفرع عليه ضغط. لو كنت دفعت بالكارت بيرجعلك فلوسك.',
        'الأوقات اللي بتظهر تقريبية.'] ] },
      { h: 'الطلب عن طريق مساعد ذكي', p: ['المساعد يقدر يدور ويقرا المنيو ويجهز الطلب، لكن ميقدرش يأكد طلب أو يدفع على Everwake. إنت اللي بتراجع الطلب وتكمله بنفسك. المساعد ممكن يغلط، فراجع الأصناف والاختيارات وملاحظات الحساسية على صفحة المطعم قبل ما تطلب.'] },
      { h: 'الحساسية', p: ['وصف الأصناف جاي من المطعم. لو عندك حساسية من حاجة، كلم الفرع قبل ما تطلب.'] },
      { h: 'التعديل والإلغاء واسترجاع الفلوس', p: ['كلم المطعم من صفحة الطلب. فلوس الكارت بيرجعها المطعم على نفس الكارت، وبتاخد الوقت اللي البنك بياخده.'] },
      { h: 'الاستخدام السليم', p: ['اكتب بيانات حقيقية، ومتطلبش حاجة مش ناوي تستلمها. إحنا أو المطعم ممكن نوقف استقبال الطلبات من رقم بيعمل كده.'] },
      { h: 'مسؤوليتنا', p: ['إحنا مسؤولين إن صفحات الطلب شغالة وإن طلبك يوصل للمطعم صح. الأكل وتوصيله وجودته مسؤولية المطعم. ومفيش حاجة هنا بتلغي حقوقك اللي قانون حماية المستهلك بيديهالك.'] }
    ]
  }
};

export async function generateMetadata(): Promise<Metadata> {
  return (await serverLang()) === 'en' ? { title: 'Terms of use | Everwake', description: TEXT.en.intro } : { title: 'شروط الاستخدام | Everwake', description: TEXT.ar.intro };
}
export default async function Terms() {
  const lang = await serverLang();
  return <Legal text={TEXT[lang]} lang={lang} contact={<Contact lang={lang} />} />;
}
