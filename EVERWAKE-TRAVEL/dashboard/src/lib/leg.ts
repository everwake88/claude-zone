// A flight line as the catalog writes it: "Horus Air HX 901 CAI → MLE", "2027-01-22 22:40 → 07:20 · direct · 2 × 23 kg"
export type Leg = { airline: string; from: string; to: string; leaves: string | null; lands: string | null; nextDay: number; stops: number | null; baggage: string };
export function leg(title: string, details = '', start?: string | null, end?: string | null): Leg | null {
  const a = title.match(/^(.*?)\s+([A-Z]{3})\s*→\s*([A-Z]{3})$/); if (!a) return null;
  const parts = details.split(' · '); const time = (parts[0] ?? '').match(/(\d{2}:\d{2})\s*→\s*(\d{2}:\d{2})/); const st = parts.find((p) => /^direct$|stop/i.test(p));
  return { airline: a[1], from: a[2], to: a[3], leaves: time?.[1] ?? null, lands: time?.[2] ?? null, nextDay: start && end ? Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 864e5)) : 0,
    stops: !st ? null : /^direct$/i.test(st) ? 0 : Number(st.match(/\d+/)?.[0] ?? 1), baggage: parts.filter((p, i) => i > 0 && p !== st).join(' · ') };
}
