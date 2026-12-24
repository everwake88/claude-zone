import type { Metadata } from 'next';
import { Contact, Legal, type LegalText } from '@/components/eat/Legal';
import { serverLang } from '@/lib/i18n-server';

export const dynamic = 'force-dynamic';

const TEXT: Record<'ar' | 'en', LegalText> = {
  en: {
    title: 'Privacy', updated: 'Last updated 24 December 2026',
    intro: 'Everwake runs the ordering pages, the QR menus and the WhatsApp ordering of the restaurants that use it. This page says what we keep when you order, why, and who sees it.',
    parts: [
      { h: 'What we collect when you order', p: [[
        'Your name and mobile number, so the restaurant can prepare the order and call you about it.',
        'For delivery: your area, address and landmark, and your location if you choose to share it.',
        'What you ordered, your notes, how you pay, and the order’s progress.',
        'If you claim a gift: your birthday and email when you add them, and whether you agreed to receive offers.',
        'If you rate an order: your rating and comment.'], 'We do not ask for your card number. Card payments happen on the payment company’s own page, and we receive only whether the payment went through.'] },
      { h: 'When you order through an AI assistant', p: [
        'If you use Everwake inside ChatGPT, Claude or another assistant, the assistant sends us what it needs to answer you: what you want to eat, your area, and the dishes in your cart. We do not ask the assistant for your name, number, address or payment details, and we do not receive your conversation.',
        'You add your name, number, address and payment yourself on the restaurant’s page. The assistant can ask us how the order is going, and we answer with its status only.',
        'A cart that is never ordered is deleted within 7 days. What the assistant itself keeps is covered by its own privacy policy.'] },
      { h: 'Who sees it', p: [[
        'The restaurant you order from, its staff and its drivers.',
        'The restaurant’s cashier system, when it has connected one to Everwake.',
        'The payment company, when you pay by card.',
        'WhatsApp, when you confirm an order or receive updates there.',
        'The companies that host our database, website and messages, and the AI service that helps answer WhatsApp messages. They work for us and may not use your details for themselves.'], 'We do not sell your details and we do not use them for advertising by other companies.'] },
      { h: 'How long we keep it', p: ['The restaurant keeps its orders and customer list while it uses Everwake, because it needs them for its accounts and for your reward points. Phone alerts are deleted two days after the order. You or the restaurant can ask us to delete them.'] },
      { h: 'Offers and messages', p: ['You get offers on WhatsApp only if you agreed to them. Reply STOP to end them. Messages about an order you placed are not offers.'] },
      { h: 'On your phone', p: ['The ordering page keeps your cart, name, number, address and language on your own phone so you don’t type them again. Clearing the site’s data in your browser removes them. We do not use advertising cookies.'] },
      { h: 'Your choices', p: ['You can ask to see the details we hold about you, correct them, or have them deleted. Ask the restaurant, or write to us.'] }
    ]
  },
  ar: {
    title: 'الخصوصية', updated: 'آخر تحديث 24 ديسمبر 2026',
    intro: 'Everwake بتشغّل صفحات الطلب ومنيو الـ QR والطلب على واتساب للمطاعم اللي بتستخدمها. الصفحة دي بتقولك بنحتفظ بإيه لما بتطلب، وليه، ومين بيشوفه.',
    parts: [
      { h: 'بنجمع إيه لما بتطلب', p: [[
        'اسمك ورقم موبايلك، عشان المطعم يجهز الطلب ويكلمك لو احتاج.',
        'للتوصيل: منطقتك وعنوانك والعلامة المميزة، ومكانك على الخريطة لو اخترت تشاركه.',
        'طلبت إيه، وملاحظاتك، وطريقة الدفع، والطلب وصل لفين.',
        'لو أخدت هدية: تاريخ ميلادك وإيميلك لو كتبتهم، وموافقتك على استلام العروض.',
        'لو قيّمت الطلب: التقييم والتعليق.'], 'مش بنطلب رقم الكارت. الدفع بالكارت بيتم على صفحة شركة الدفع نفسها، وبيوصلنا بس إن الدفع تم أو لأ.'] },
      { h: 'لو بتطلب عن طريق مساعد ذكي', p: [
        'لو بتستخدم Everwake من ChatGPT أو Claude أو مساعد تاني، المساعد بيبعتلنا اللي محتاجه عشان يرد عليك: نفسك في إيه، ومنطقتك، والأصناف اللي في طلبك. مش بنطلب من المساعد اسمك ولا رقمك ولا عنوانك ولا بيانات الدفع، ومحادثتك مش بتوصلنا.',
        'إنت اللي بتكتب اسمك ورقمك وعنوانك وبتدفع بنفسك على صفحة المطعم. المساعد يقدر يسألنا الطلب وصل لفين، وبنرد عليه بالحالة بس.',
        'الطلب اللي متكملش بيتمسح خلال 7 أيام. واللي المساعد نفسه بيحتفظ بيه بتحكمه سياسة الخصوصية بتاعته.'] },
      { h: 'مين بيشوف البيانات', p: [[
        'المطعم اللي بتطلب منه وموظفينه ومناديبه.',
        'سيستم الكاشير بتاع المطعم، لو المطعم رابطه بـ Everwake.',
        'شركة الدفع، لو دفعت بالكارت.',
        'واتساب، لو أكدت الطلب أو استلمت التحديثات عليه.',
        'الشركات اللي بتستضيف قاعدة البيانات والموقع والرسايل، وخدمة الذكاء الاصطناعي اللي بتساعد في الرد على واتساب. بيشتغلوا لحسابنا ومينفعش يستخدموا بياناتك لنفسهم.'], 'مش بنبيع بياناتك، ومش بنستخدمها في إعلانات لشركات تانية.'] },
      { h: 'بنحتفظ بيها قد إيه', p: ['المطعم بيحتفظ بطلباته وقايمة عملائه طول ما هو بيستخدم Everwake، عشان حساباته ونقاط مكافآتك. تنبيهات الموبايل بتتمسح بعد يومين من الطلب. وتقدر إنت أو المطعم تطلبوا مننا نمسحها.'] },
      { h: 'العروض والرسايل', p: ['العروض بتوصلك على واتساب بس لو وافقت عليها. ابعت «إيقاف» وهتقف. الرسايل عن طلب إنت عملته مش عروض.'] },
      { h: 'على موبايلك', p: ['صفحة الطلب بتحفظ طلبك واسمك ورقمك وعنوانك واللغة على موبايلك إنت، عشان متكتبهمش كل مرة. لو مسحت بيانات الموقع من المتصفح بيتمسحوا. مش بنستخدم كوكيز إعلانات.'] },
      { h: 'اختياراتك', p: ['تقدر تطلب تشوف البيانات اللي عندنا عنك، أو تصلحها، أو نمسحها. اطلب من المطعم أو ابعتلنا.'] }
    ]
  }
};

export async function generateMetadata(): Promise<Metadata> {
  return (await serverLang()) === 'en' ? { title: 'Privacy | Everwake', description: TEXT.en.intro } : { title: 'الخصوصية | Everwake', description: TEXT.ar.intro };
}
export default async function Privacy() {
  const lang = await serverLang();
  return <Legal text={TEXT[lang]} lang={lang} contact={<Contact lang={lang} />} />;
}
