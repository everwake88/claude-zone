'use client';
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useT } from './client';
export type Day = { day: number; title: string; items: string[] };
/** day by day: a title and one thing to do per line. The form gets it as JSON in the field "itinerary". */
export function ItineraryEditor({ value, name = 'itinerary' }: { value: Day[]; name?: string }) {
  const t = useT(); const [days, set] = useState<(Day & { k: number })[]>(value.map((d, i) => ({ ...d, items: d.items ?? [], k: i }))); const edit = (k: number, p: Partial<Day>) => set((x) => x.map((d) => (d.k === k ? { ...d, ...p } : d)));
  return (
    <div className="grid gap-3"><input type="hidden" name={name} value={JSON.stringify(days.map(({ k, ...d }) => ({ ...d, day: Number(d.day) || k + 1, items: d.items.map((x) => x.trim()).filter(Boolean) })))} />
      {days.map((d) => <div key={d.k} className="grid grid-cols-[64px_minmax(0,1fr)_auto] gap-2 items-start"><input type="number" min={1} className="input" value={d.day} onChange={(e) => edit(d.k, { day: +e.target.value })} aria-label={t('Day', 'اليوم')} /><div className="grid gap-1.5"><input className="input" dir="auto" value={d.title} onChange={(e) => edit(d.k, { title: e.target.value })} placeholder={t('Arrival and the old town', 'الوصول والمدينة القديمة')} aria-label={t('Title of the day', 'عنوان اليوم')} /><textarea className="textarea !min-h-[60px]" dir="auto" value={d.items.join('\n')} onChange={(e) => edit(d.k, { items: e.target.value.split('\n') })} placeholder={t('One line for each thing', 'سطر لكل نشاط')} aria-label={t('What happens', 'البرنامج')} /></div><button type="button" className="icon-btn" onClick={() => set((x) => x.filter((y) => y.k !== d.k))} aria-label={t('Remove the day', 'حذف اليوم')}><Trash2 /></button></div>)}
      <button type="button" className="btn sm justify-self-start" onClick={() => set((x) => [...x, { day: Math.max(0, ...x.map((y) => y.day)) + 1, title: '', items: [], k: Date.now() }])}><Plus />{t('Add a day', 'أضف يوماً')}</button></div>);
}
