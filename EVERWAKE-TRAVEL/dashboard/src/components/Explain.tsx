'use client';
import { useState, useTransition } from 'react';
import { Sparkles } from 'lucide-react';
import { explainPeriod } from '@/actions/insight';
import { Spin, toast, useT } from './client';
export function Explain({ from, to }: { from: string; to: string }) {
  const t = useT(); const [busy, start] = useTransition(); const [p, setP] = useState<{ finding: string; do: string }[] | null>(null);
  const go = () => start(async () => { const fd = new FormData(); fd.set('from', from); fd.set('to', to); const r = await explainPeriod(null, fd); if (r?.ok) setP(r.data as typeof p); else toast(r?.error ?? t('It could not be read.', 'تعذرت القراءة.'), true); });
  if (!p) return <button type="button" className="btn" onClick={go} disabled={busy} aria-busy={busy || undefined}>{busy ? <Spin /> : <Sparkles />}{t('What do these numbers say?', 'ماذا تقول هذه الأرقام؟')}</button>;
  return <section className="card px-5 py-4 mb-5 basis-full" aria-live="polite"><h2 className="font-semibold text-[15.5px] mb-2.5">{t('What stands out', 'أهم ما يظهر')}</h2><ol className="grid gap-3">{p.map((x, i) => <li key={i} className="text-[14.5px]"><p dir="auto">{x.finding}</p><p className="text-ink-2 mt-0.5" dir="auto">{x.do}</p></li>)}</ol><p className="text-[12.5px] text-muted mt-3">{t('Written by AI from the figures on this page.', 'كتبه الذكاء الاصطناعي من أرقام هذه الصفحة.')}</p></section>;
}
