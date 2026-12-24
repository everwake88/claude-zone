import type { ReactNode } from 'react';
import { lalezar, readex } from '@/lib/fonts';

export interface LegalText { title: string; updated: string; intro: string; parts: { h: string; p: (string | string[])[] }[] }

// the privacy and terms pages: one readable column
export function Legal({ text, lang, contact }: { text: LegalText; lang: 'ar' | 'en'; contact: ReactNode }) {
  const other = lang === 'ar' ? 'en' : 'ar';
  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className={`qr-root ${lalezar.variable} ${readex.variable} min-h-screen`}>
      <div className="mx-auto max-w-[44rem] px-5 pb-24 pt-4">
        <div className="flex items-center justify-between">
          <a href="/eat" className="flex min-h-11 items-center gap-2.5 text-lg font-semibold"><img src="/icon.svg" alt="" className="size-9 rounded-lg" /> Everwake</a>
          <a href={`?lang=${other}`} hrefLang={other} className="flex min-h-11 items-center font-medium underline underline-offset-4">{lang === 'ar' ? 'English' : 'عربي'}</a>
        </div>
        <h1 className="board mt-10 text-[52px]">{text.title}</h1>
        <p className="mt-2 text-[#6E6A64]">{text.updated}</p>
        <p className="mt-6 text-lg leading-relaxed">{text.intro}</p>
        {text.parts.map(s => (
          <section key={s.h} className="mt-10">
            <h2 className="text-xl font-semibold">{s.h}</h2>
            {s.p.map((p, i) => Array.isArray(p)
              ? <ul key={i} className="mt-3 list-disc space-y-2 ps-5 leading-relaxed">{p.map(x => <li key={x}>{x}</li>)}</ul>
              : <p key={i} className="mt-3 leading-relaxed">{p}</p>)}
          </section>
        ))}
        <section className="mt-10"><h2 className="text-xl font-semibold">{lang === 'ar' ? 'تكلمنا إزاي' : 'How to reach us'}</h2><div className="mt-3 leading-relaxed">{contact}</div></section>
      </div>
    </div>
  );
}

export function Contact({ lang }: { lang: 'ar' | 'en' }) {
  const mail = process.env.SUPPORT_EMAIL;
  return (
    <p>
      {lang === 'ar' ? 'بخصوص طلب معين، كلم المطعم من صفحة الطلب. لأي حاجة تانية: ' : 'About a particular order, contact the restaurant from the order’s page. For anything else: '}
      {mail ? <a href={`mailto:${mail}`} dir="ltr" className="font-semibold underline underline-offset-4">{mail}</a>
            : <a href="https://www.everwake.tech/" dir="ltr" className="font-semibold underline underline-offset-4">everwake.tech</a>}
    </p>
  );
}
