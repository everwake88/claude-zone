import type { ReactNode } from 'react';
import { Plane } from 'lucide-react';
import type { Lang, T } from '@/lib/i18n';
import { day, dots, nightsText, range } from '@/lib/format';
import { leg } from '@/lib/leg';
import { termText, w } from '@/lib/words';
export type Step = { id?: string; kind: string; title: string; title_ar?: string; details?: string; about?: string; stars?: number | null; image?: string | null; start_date?: string | null; end_date?: string | null; nights?: number | null; qty?: number; meal_plan?: string | null; state?: 'on' | 'off' | 'no'; foot?: ReactNode };
const two = (d: string, l: Lang) => { const s = day(d, l, { year: false }).split(' '); return [s[0], s.slice(1).join(' ')]; };
/** the trip as a route: what happens, in the order it happens */
export function Way({ steps, lang, t }: { steps: Step[]; lang: Lang; t: T }) {
  let last = '';
  return <ol className="way">{steps.map((s, i) => { const [d, m] = s.start_date ? two(s.start_date, lang) : ['', '']; const same = s.start_date === last; last = s.start_date ?? last; const f = s.kind === 'flight' ? leg(s.title, s.details, s.start_date, s.end_date) : null; const name = lang === 'ar' && s.title_ar ? s.title_ar : s.title; const [place, room] = s.kind === 'hotel' && name.includes(' — ') ? name.split(' — ') : [name, ''];
    return <li key={s.id ?? i}><div className="when">{!same && d && <><b>{d}</b>{m}</>}</div><div className="rail"><i className={s.state ?? ''} aria-hidden /></div><div className="what">
      {f ? <><h3><bdi>{f.airline}</bdi></h3><div className="fly" role="img" aria-label={t(`${f.from} ${f.leaves ?? ''} to ${f.to} ${f.lands ?? ''}`, `من ${f.from} ${f.leaves ?? ''} إلى ${f.to} ${f.lands ?? ''}`)}><div><b>{f.leaves ?? f.from}</b>{f.leaves && <span>{f.from}</span>}</div><div className="path"><Plane aria-hidden /></div><div><b>{f.lands ?? f.to}</b>{f.lands && <span>{f.to}</span>}</div></div><p className="text-[15px] text-ink-2">{dots([f.nextDay > 0 && f.lands && t('Lands the next day', 'الوصول في اليوم التالي'), f.stops === 0 ? t('Direct', 'مباشرة') : f.stops ? t(`${f.stops} stop${f.stops > 1 ? 's' : ''}`, f.stops === 1 ? 'توقف واحد' : `${f.stops} توقفات`) : null, f.baggage && t(`Bags ${f.baggage}`, `الأمتعة ${f.baggage}`)])}</p></>
        : <><h3><bdi>{place}</bdi></h3>{(room || s.nights || s.meal_plan) && <p className="text-[15.5px]">{dots([room, s.nights ? nightsText(s.nights, lang) : null, s.meal_plan && w('MEAL', s.meal_plan, t), s.stars && t(`${s.stars}-star`, `${s.stars} نجوم`)])}</p>}{s.nights && s.end_date ? <p className="text-[15px] text-ink-2">{range(s.start_date!, s.end_date, lang)}</p> : null}{s.about && <p className="text-[15.5px] text-ink-2 max-w-[60ch]" dir="auto">{s.about}</p>}{s.details && <p className="text-[15px] text-ink-2 max-w-[60ch]" dir="auto">{termText(s.details, lang)}</p>}</>}
      {s.foot}{s.image && <img className="photo" src={s.image} alt="" loading="lazy" />}
    </div></li>; })}</ol>;
}
export type Day = { day: number; title: string; title_ar?: string; text?: string; items?: string[]; city?: string };
export function Days({ days, lang, t, today }: { days: Day[]; lang: Lang; t: T; today?: number }) {
  return <ol className="grid gap-x-14 gap-y-7 md:grid-cols-2">{days.map((d) => <li key={d.day} className={`grid gap-1 content-start keep ${today === d.day ? 'rounded-xl p-4 -m-4 bg-well' : ''}`}><p className="text-[15px] text-muted">{today === d.day ? t(`Today, day ${d.day}`, `اليوم، يوم ${d.day}`) : t(`Day ${d.day}`, `يوم ${d.day}`)}</p><h3 dir="auto">{(lang === 'ar' && d.title_ar) || d.title}</h3>{d.text && <p className="text-ink-2" dir="auto">{d.text}</p>}{(d.items?.length ?? 0) > 0 && <p className="text-ink-2" dir="auto">{d.items!.join(lang === 'ar' ? '، ' : ', ')}</p>}</li>)}</ol>;
}
