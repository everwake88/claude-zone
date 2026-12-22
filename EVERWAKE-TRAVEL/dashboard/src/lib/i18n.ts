// Both languages sit next to each other where the words are used: t('Bookings', 'الحجوزات').
export type Lang = 'ar' | 'en';
export type T = (en: string, ar: string) => string;
export const translator = (lang: Lang): T => (en, ar) => (lang === 'ar' ? ar : en);
export const dirOf = (lang: Lang) => (lang === 'ar' ? 'rtl' as const : 'ltr' as const);
