import { headers } from 'next/headers';
import { getT } from '@/lib/auth';
import { setLanguage } from '@/actions/auth';
import { Mark } from './ui';

// Sign-in: the form on one side; on the other, the product's own mark drawn large, a trip with every stop confirmed.
export async function AuthShell({ title, sub, children, back }: { title: string; sub: string; children: React.ReactNode; back: string }) {
  const { t, lang } = await getT(); void (await headers());
  const stops = [t('Cairo', 'القاهرة'), t('Flight', 'الطيران'), t('Transfer', 'الانتقال'), t('Hotel', 'الفندق'), t('Home again', 'العودة')];
  return (
    <div className="min-h-dvh grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] bg-sheet">
      <main className="flex flex-col px-6 sm:px-12 py-7">
        <div className="flex items-center justify-between"><span className="flex items-center gap-2.5 font-semibold text-[15px]"><Mark />Everwake Travel</span>
          <form action={setLanguage}><input type="hidden" name="lang" value={lang === 'ar' ? 'en' : 'ar'} /><input type="hidden" name="back" value={back} /><button className="btn quiet" lang={lang === 'ar' ? 'en' : 'ar'}>{lang === 'ar' ? 'English' : 'العربية'}</button></form></div>
        <div className="m-auto w-full max-w-[360px] py-10"><h1 className="text-[26px] font-semibold leading-tight">{title}</h1><p className="text-muted mt-1.5 mb-7">{sub}</p>{children}</div>
        <p className="text-[12.5px] text-muted">{t('Made by Everwake', 'من Everwake')}</p>
      </main>
      <aside className="hidden lg:flex flex-col justify-center bg-ink text-white px-16" aria-hidden="true">
        <svg viewBox="0 0 560 360" className="w-full max-w-[600px]" style={{ transform: lang === 'ar' ? 'scaleX(-1)' : undefined }}>
          <path d="M20 300C120 300 110 210 200 205S330 170 380 130 480 60 540 60" fill="none" stroke="#7fb6c1" strokeWidth="5" strokeLinecap="round" />
          {[[20, 300], [172, 210], [300, 178], [400, 113], [540, 60]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r={i === 4 ? 17 : 11} fill={i === 4 ? '#f5b800' : '#0b222e'} stroke={i === 4 ? '#f5b800' : '#fff'} strokeWidth="5" />)}
        </svg>
        <div className="flex justify-between max-w-[600px] mt-2 text-[14px] text-[#b9cbd2]">{stops.map((s) => <span key={s}>{s}</span>)}</div>
        <p className="mt-14 text-[22px] leading-snug max-w-[24ch] font-medium">{t('Every message, offer and booking, on one line.', 'كل رسالة وعرض وحجز، على خط واحد.')}</p>
      </aside>
    </div>
  );
}
