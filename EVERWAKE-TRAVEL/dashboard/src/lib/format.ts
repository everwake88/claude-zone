import type { Lang } from './i18n';

const loc = (l: Lang) => (l === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');
const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const num = (n: number | null | undefined) => (n == null ? '—' : nf.format(n));
/** 4,070 USD — cents only when there are any */
export function money(n: number | null | undefined, cur?: string | null): string {
  if (n == null) return '—';
  const v = Math.round(n * 100) / 100;
  const x = Number.isInteger(v) ? nf.format(v) : nf2.format(v);
  return cur ? `\u2066${x} ${cur}\u2069` : x;   // isolated: the amount and its currency keep their order inside Arabic
}
/** facts on one line. Each is isolated, so an Arabic date beside a Latin code never trades places with it. */
export const dots = (xs: unknown[]) => xs.filter(Boolean).map((x) => `\u2068${x}\u2069`).join(' · ');
/** 12.4k: for axes and tight tiles only */
export function short(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e6) return `${nf.format(Math.round(n / 1e4) / 100)}M`;
  if (a >= 1e4) return `${nf.format(Math.round(n / 1e3))}k`;
  if (a >= 1e3) return `${nf.format(Math.round(n / 100) / 10)}k`;
  return nf.format(Math.round(n));
}
export const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');

const asDate = (d: string | Date) => (typeof d === 'string' ? new Date(d.length === 10 ? `${d}T12:00:00Z` : d) : d);
const thisYear = () => new Date().getUTCFullYear();
/** 12 Jan · 12 يناير (with the year when it is not this one) */
export function day(d: string | Date | null | undefined, l: Lang, o: { week?: boolean; year?: boolean; tz?: string } = {}): string {
  if (!d) return '—';
  const x = asDate(d);
  return new Intl.DateTimeFormat(loc(l), {
    day: 'numeric', month: 'short', weekday: o.week ? 'short' : undefined,
    year: o.year ?? x.getUTCFullYear() !== thisYear() ? 'numeric' : undefined, timeZone: typeof d === 'string' && d.length === 10 ? 'UTC' : o.tz ?? 'Africa/Cairo'
  }).format(x);
}
export function range(a: string | null, b: string | null, l: Lang): string {
  if (!a) return '—';
  if (!b || a === b) return day(a, l);
  const x = asDate(a), y = asDate(b);
  if (x.getUTCMonth() === y.getUTCMonth() && x.getUTCFullYear() === y.getUTCFullYear()) return `${x.getUTCDate()} – ${day(b, l)}`;
  return `${day(a, l)} – ${day(b, l)}`;
}
export function clock(d: string | Date, l: Lang, tz = 'Africa/Cairo'): string {
  return new Intl.DateTimeFormat(loc(l), { hour: 'numeric', minute: '2-digit', timeZone: tz }).format(asDate(d));
}
export function dateTime(d: string | Date | null | undefined, l: Lang, tz = 'Africa/Cairo'): string {
  return d ? `${day(d, l, { tz })}${l === 'ar' ? '، ' : ', '}${clock(d, l, tz)}` : '—';
}
export function month(ym: string, l: Lang, long = false): string {
  return new Intl.DateTimeFormat(loc(l), { month: long ? 'long' : 'short', year: long ? 'numeric' : undefined, timeZone: 'UTC' }).format(new Date(`${ym}-15T12:00:00Z`));
}
/** 5 min ago · منذ 5 د */
export function ago(d: string | Date | null | undefined, l: Lang): string {
  if (!d) return '—';
  const s = Math.max(0, (Date.now() - asDate(d).getTime()) / 1000), ar = l === 'ar';
  if (s < 60) return ar ? 'الآن' : 'now';
  if (s < 3600) { const m = Math.floor(s / 60); return ar ? `منذ ${m} د` : `${m} min ago`; }
  if (s < 86400) { const h = Math.floor(s / 3600); return ar ? `منذ ${h} س` : `${h} h ago`; }
  const n = Math.floor(s / 86400);
  if (n < 7) return ar ? (n === 1 ? 'أمس' : n === 2 ? 'منذ يومين' : `منذ ${n} أيام`) : n === 1 ? 'yesterday' : `${n} days ago`;
  return day(d, l);
}
export function secs(s: number | null | undefined, l: Lang): string {
  if (s == null) return '—';
  const ar = l === 'ar';
  if (s < 90) return ar ? `${Math.round(s)} ث` : `${Math.round(s)} s`;
  if (s < 5400) return ar ? `${Math.round(s / 60)} د` : `${Math.round(s / 60)} min`;
  return ar ? `${Math.round(s / 360) / 10} س` : `${Math.round(s / 360) / 10} h`;
}
export const daysTo = (d: string, today: string) => Math.round((asDate(d).getTime() - asDate(today).getTime()) / 864e5);

/** how Arabic counts: 1 مسافر · 2 مسافران · 3-10 مسافرين · 11+ مسافر */
export function arCount(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  const r = n % 100;
  return r >= 3 && r <= 10 ? `${n} ${few}` : `${n} ${many}`;
}
export const people = (n: number, l: Lang) => (l === 'ar' ? arCount(n, 'مسافر واحد', 'مسافران', 'مسافرين', 'مسافر') : n === 1 ? '1 traveller' : `${n} travellers`);
export const nightsText = (n: number, l: Lang) => (l === 'ar' ? arCount(n, 'ليلة', 'ليلتان', 'ليالٍ', 'ليلة') : n === 1 ? '1 night' : `${n} nights`);
export const daysText = (n: number, l: Lang) => (l === 'ar' ? arCount(n, 'يوم', 'يومان', 'أيام', 'يوم') : n === 1 ? '1 day' : `${n} days`);

const COMPOUND = /^(عبد|أبو|ابو|أم|ام)$/;
export function initials(name: string): string {
  const w = name.trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '·';
  const first = [...w[0]][0] ?? '·';
  const rest = w.slice(COMPOUND.test(w[0]) ? 2 : 1);
  const last = rest.length ? [...rest[rest.length - 1].replace(/^ال/, '')][0] : '';
  // two Arabic letters side by side would join into a word: a thin gap keeps them initials
  return /[\u0600-\u06FF]/.test(first) ? (last ? `${first}\u200C${last}` : first) : (first + (last ?? '')).toUpperCase();
}
/** a person keeps one pale tint everywhere; neighbours in a list land at least 60 degrees apart */
export function tint(id: string): { background: string; color: string } {
  let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = [18, 78, 142, 192, 224, 332][h % 6];
  return { background: `hsl(${hue} 42% 90%)`, color: `hsl(${hue} 48% 26%)` };
}
export const phoneText = (p: string | null | undefined) => (p ? (p.startsWith('+') ? p : /^\d{9,}$/.test(p) ? `+${p}` : p) : '');

/** EG → Egypt · مصر (a name that is already written out stays as it is) */
export function country(c: string | null | undefined, l: Lang): string { if (!c) return '—'; if (!/^[A-Za-z]{2}$/.test(c)) return c; try { return new Intl.DisplayNames([l], { type: 'region' }).of(c.toUpperCase()) ?? c; } catch { return c; } }
/** 1 trip, 2 trips · رحلة واحدة، رحلتان */
export const tripsText = (n: number, l: Lang) => (l === 'ar' ? arCount(n, 'رحلة واحدة', 'رحلتان', 'رحلات', 'رحلة') : n === 1 ? '1 trip' : `${n} trips`);
