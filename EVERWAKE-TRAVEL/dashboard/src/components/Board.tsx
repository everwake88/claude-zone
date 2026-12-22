'use client';
import Link from 'next/link';
import { startTransition, useOptimistic, useState } from 'react';
import { moveLead } from '@/actions/sales';
import { dots, ago, day, money, people } from '@/lib/format';
import { tripTitle, w } from '@/lib/words';
import { toast, useLang, useT } from './client';

export type LeadCard = { id: string; customer: string; title: string; stage: string; score: number; start_date: string | null; budget: number | null; budget_currency: string | null; people: number; assignee: string | null; at: string; offer: string | null; next_step: string; waiting: boolean };
/** the open sales, one column a stage. Drag a card, or open it and change the stage there (keyboard and phone). */
export function Board({ cards, stages, hrefBase }: { cards: LeadCard[]; stages: string[]; hrefBase: string }) {
  const t = useT(); const lang = useLang(); const [over, setOver] = useState<string | null>(null);
  const [list, move] = useOptimistic(cards, (s, x: { id: string; stage: string }) => s.map((c) => (c.id === x.id ? { ...c, stage: x.stage } : c)));
  const drop = (id: string, stage: string) => { setOver(null); const c = list.find((x) => x.id === id); if (!c || c.stage === stage) return; startTransition(async () => { move({ id, stage }); const fd = new FormData(); fd.set('id', id); fd.set('stage', stage); const r = await moveLead(null, fd); if (r?.error) toast(r.error, true); }); };
  return (
    <div className="scroll-x -mx-4 lg:-mx-7 px-4 lg:px-7 pb-2"><div className="grid gap-3 min-w-[1040px]" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>
      {stages.map((s) => { const mine = list.filter((c) => c.stage === s); return (
        <section key={s} className={`rounded-xl p-2 min-h-[380px] transition-colors ${over === s ? 'bg-lagoon-wash' : 'bg-well'}`} onDragOver={(e) => { e.preventDefault(); setOver(s); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }} onDrop={(e) => { e.preventDefault(); drop(e.dataTransfer.getData('text/plain'), s); }}>
          <h2 className="flex items-baseline justify-between px-2 py-1.5 text-[13.5px] font-semibold">{w('STAGE', s, t)}<span className="font-normal text-muted">{mine.length}</span></h2>
          <ul className="grid gap-2">{mine.map((c) => (
            <li key={c.id} draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', c.id); e.dataTransfer.effectAllowed = 'move'; }}>
              <Link href={`${hrefBase}${c.id}`} scroll={false} draggable={false} className="block bg-white border border-line rounded-[10px] p-3 hover:border-line-2 cursor-grab active:cursor-grabbing">
                <span className="flex items-baseline justify-between gap-2"><bdi className="font-medium truncate">{c.customer}</bdi><span className={`text-[13px] flex-none ${c.score >= 60 ? 'font-semibold' : 'text-muted'}`} title={t('How close to booking, out of 100', 'مدى القرب من الحجز من 100')}>{c.score}</span></span>
                <span className="block text-[13px] mt-0.5 line-clamp-2"><bdi>{tripTitle(c.title, t, lang) || t('Trip not clear yet', 'الرحلة لم تتضح بعد')}</bdi></span>
                <span className="sub mt-1.5">{dots([c.start_date && day(c.start_date, lang), c.people > 0 && people(c.people, lang), c.budget && money(c.budget, c.budget_currency)]) || t('No dates yet', 'بدون موعد بعد')}</span>
                {c.next_step && <span className="block text-[12.5px] mt-1.5 text-sign-ink"><bdi>{c.next_step}</bdi></span>}
                <span className="flex justify-between gap-2 mt-2 text-[12px] text-muted"><span className="truncate">{c.assignee ?? t('Nobody yet', 'بلا مسؤول')}</span><span className="flex-none">{ago(c.at, lang)}</span></span>
              </Link></li>))}</ul>
          {!mine.length && <p className="px-2 py-6 text-center text-[12.5px] text-muted">{t('Empty', 'لا شيء')}</p>}
        </section>); })}
    </div></div>);
}
