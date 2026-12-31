'use client';
// Charts drawn to the app's rules: one hue, a visible zero, few gridlines, the exact figures on hover, on focus and in a table.
import { useId, useState, type ReactNode } from 'react';
import { short } from '@/lib/format';
import { useT } from './client';

export function steps(max: number, n = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / n, mag = 10 ** Math.floor(Math.log10(raw)), unit = [1, 2, 2.5, 5, 10].map((x) => x * mag).find((x) => x >= raw)!;
  const top = Math.ceil(max / unit) * unit; return Array.from({ length: Math.round(top / unit) + 1 }, (_, i) => i * unit);
}
export type Bar = { key: string; label: string; full: string; value: number; part?: number; soft?: boolean };
/** Columns over time. `part` is a share of the same column (profit inside sales), drawn in the darker step. */
export function Columns({ bars, height = 168, unit = '', partName, wholeName, every, caption }: { bars: Bar[]; height?: number; unit?: string; partName?: string; wholeName?: string; every?: number; caption: string }) {
  const t = useT(); const [at, setAt] = useState<number | null>(null); const [table, setTable] = useState(false); const id = useId();
  const ticks = steps(Math.max(0, ...bars.map((b) => b.value))), top = ticks[ticks.length - 1]; const gap = every ?? Math.max(1, Math.ceil(bars.length / 4)); const many = bars.length > 14; const b = at == null ? null : bars[at];
  const say = (n: number) => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(n)}${unit ? ` ${unit}` : ''}`;
  if (table) return (
    <div><div className="scroll-x max-h-[260px] overflow-y-auto"><table className="tbl"><caption className="sr-only">{caption}</caption><thead><tr><th>{t('Date', 'التاريخ')}</th><th className="n">{wholeName ?? caption}</th>{partName && <th className="n">{partName}</th>}</tr></thead>
      <tbody>{bars.map((x) => <tr key={x.key}><td>{x.full}</td><td className="n">{say(x.value)}</td>{partName && <td className="n">{say(x.part ?? 0)}</td>}</tr>)}</tbody></table></div><button type="button" className="link text-[12.5px] mt-2 bg-transparent border-0 p-0" onClick={() => setTable(false)}>{t('Show the chart', 'اعرض الرسم')}</button></div>);
  return (
    <figure aria-labelledby={id} className="m-0">
      <figcaption id={id} className="sr-only">{caption}</figcaption>
      {partName && <div className="flex gap-4 text-[12.5px] text-muted mb-2"><span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-[3px] bg-lagoon-mid" />{wholeName}</span><span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-[3px] bg-lagoon-deep" />{partName}</span></div>}
      <div className="relative grid" style={{ gridTemplateColumns: 'auto 1fr', columnGap: 8 }}>
        <div className="relative text-[11.5px] text-muted text-end" style={{ height, minWidth: 26 }}>{ticks.map((k) => <span key={k} className="absolute end-0 leading-none" style={{ bottom: `calc(${(k / top) * 100}% - 5px)` }}>{short(k)}</span>)}</div>
        <div className="relative" style={{ height }} onMouseLeave={() => setAt(null)}>
          {ticks.map((k) => <span key={k} className={`absolute inset-x-0 h-px ${k === 0 ? 'bg-line-2' : 'bg-line'}`} style={{ bottom: `${(k / top) * 100}%` }} />)}
          <div className="absolute inset-0 flex items-end" style={{ gap: bars.length > 20 ? 2 : 6 }}>
            {bars.map((x, i) => (
              <div key={x.key} className="relative flex-1 h-full flex items-end justify-center outline-none" tabIndex={0} role="img" aria-label={`${x.full}: ${say(x.value)}${partName ? `, ${partName} ${say(x.part ?? 0)}` : ''}`} onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}>
                <span className={`relative w-full max-w-[34px] rounded-t-[3px] overflow-hidden ${partName ? 'bg-lagoon-mid' : x.soft ? 'bg-lagoon-mid' : 'bg-lagoon'} ${at != null && at !== i ? 'opacity-55' : ''}`} style={{ height: `${(x.value / top) * 100}%`, minHeight: x.value > 0 ? 2 : 0 }}>
                  {partName && x.value > 0 && <span className="absolute bottom-0 inset-x-0 bg-lagoon-deep" style={{ height: `${Math.max(0, Math.min(1, (x.part ?? 0) / x.value)) * 100}%` }} />}
                </span>
              </div>))}
          </div>
          {b && at != null && <div className="absolute z-10 -top-1 pointer-events-none bg-ink text-white rounded-lg px-2.5 py-1.5 text-[12.5px] whitespace-nowrap" style={{ insetInlineStart: `${((at + 0.5) / bars.length) * 100}%`, transform: `translateX(calc(${at > bars.length / 2 ? -100 : 0}% * var(--dir)))` }}><span className="block text-[#b9cbd2]">{b.full}</span><bdi>{say(b.value)}</bdi>{partName && <span className="block"><span className="text-[#b9cbd2]">{partName} </span><bdi>{say(b.part ?? 0)}</bdi></span>}</div>}
        </div>
        <span />
        {/* few enough labels that they never touch; on a long series the last one ends at the edge */}
        <div className="flex mt-1.5 text-[11.5px] text-muted" style={{ gap: bars.length > 20 ? 2 : 6 }}>{bars.map((x, i) => <span key={x.key} className="relative flex-1 h-4" style={{ width: 0 }}>{(many ? (bars.length - 1 - i) % gap === 0 : bars.length <= 8 || i % 2 === 0) && <span className={`absolute whitespace-nowrap ${many ? 'end-0' : 'start-1/2'}`} style={many ? undefined : { transform: 'translateX(calc(-50% * var(--dir)))' }}>{x.label}</span>}</span>)}</div>
      </div>
      <button type="button" className="link text-[12.5px] mt-2 bg-transparent border-0 p-0" onClick={() => setTable(true)}>{t('Show as a table', 'اعرض كجدول')}</button>
    </figure>
  );
}
/** a ranking: the label and the figure in ink, a thin bar underneath as long as its share of the largest */
export function BarList({ rows, empty }: { rows: { key: string; label: ReactNode; value: number; text: ReactNode; sub?: ReactNode }[]; empty?: string }) {
  const top = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="text-muted text-[13.5px]">{empty}</p>;
  return <ul className="grid gap-3">{rows.map((r, i) => <li key={r.key}><div className="flex items-baseline justify-between gap-3 text-[13.5px]"><span className="min-w-0 truncate">{r.label}{r.sub && <span className="text-muted"> · {r.sub}</span>}</span><span className="flex-none">{r.text}</span></div><span className="block h-[5px] mt-1.5 rounded-full bg-well"><span className={`block h-full rounded-full ${i === 0 ? 'bg-lagoon' : 'bg-lagoon-mid'}`} style={{ width: `${(r.value / top) * 100}%` }} /></span></li>)}</ul>;
}
/** requests becoming bookings: each step as wide as the people who reached it */
export function Funnel({ steps: s }: { steps: { key: string; label: string; n: number; note?: string }[] }) {
  const top = Math.max(1, s[0]?.n ?? 1);
  return <ol className="grid gap-2">{s.map((x, i) => <li key={x.key} className="grid items-center gap-3" style={{ gridTemplateColumns: 'minmax(92px, 130px) 1fr 86px' }}><span className="text-[13.5px]">{x.label}</span><span className="block h-7 rounded-[5px] bg-well"><span className={`block h-full rounded-[5px] ${i === s.length - 1 ? 'bg-lagoon-deep' : 'bg-lagoon-mid'}`} style={{ width: `${(x.n / top) * 100}%`, minWidth: x.n ? 3 : 0 }} /></span><span className="text-end text-[13.5px]"><b className="font-semibold">{x.n}</b>{x.note && <span className="text-muted"> {x.note}</span>}</span></li>)}</ol>;
}
/** how much of something is used or paid */
export const Meter = ({ value, total, tone = 'lagoon' }: { value: number; total: number; tone?: 'lagoon' | 'pos' | 'sign' }) => (
  <span className="block h-1.5 rounded-full bg-[#e3eaeb] overflow-hidden"><span className={`block h-full rounded-full ${tone === 'pos' ? 'bg-pos' : tone === 'sign' ? 'bg-sign' : 'bg-lagoon'}`} style={{ width: `${total > 0 ? Math.min(100, (value / total) * 100) : 0}%` }} /></span>
);
