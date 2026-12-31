// The trip line: every booking drawn as the route it is. A filled stop is confirmed, a ring was asked for,
// a grey ring nobody has asked about yet, a yellow square was refused and needs another choice.
import { BadgeCheck, BedDouble, Bus, Map as MapIcon, PackageOpen, Plane, Shield, Sparkles, UtensilsCrossed, X } from 'lucide-react';
import type { T } from '@/lib/i18n';
import { w } from '@/lib/words';

const ICON = { hotel: BedDouble, flight: Plane, transfer: Bus, activity: MapIcon, meal: UtensilsCrossed, visa: BadgeCheck, insurance: Shield, extra: Sparkles, package: PackageOpen, custom: Sparkles } as Record<string, typeof Plane>;
export type Stop = { kind: string; status: string; title: string };
export const KindIcon = ({ kind, className }: { kind: string; className?: string }) => { const I = ICON[kind] ?? Sparkles; return <I className={className} aria-hidden="true" />; };
export function TripLine({ stops, t, max = 7 }: { stops: Stop[]; t: T; max?: number }) {
  const list = stops.filter((s) => s.status !== 'cancelled'); const show = list.slice(0, max); const more = list.length - show.length;
  if (!show.length) return <span className="text-muted">—</span>;
  const done = list.filter((s) => s.status === 'confirmed').length;
  return (
    <span className="trip" role="img" aria-label={t(`${done} of ${list.length} services confirmed`, `${done} من ${list.length} خدمات مؤكدة`)}>
      {show.map((s, i) => { const I = s.status === 'declined' ? X : ICON[s.kind] ?? Sparkles; return [
        i > 0 && <span key={`l${i}`} className={`leg ${s.status === 'confirmed' && show[i - 1].status === 'confirmed' ? 'on' : ''}`} />,
        <span key={i} className={`stop ${s.status}`} title={`${s.title} · ${w('ITEM', s.status, t)}`}><i><I /></i></span>]; })}
      {more > 0 && <span className="ms-1.5 text-[12px] text-muted">+{more}</span>}
    </span>
  );
}
export const TripLegend = ({ t }: { t: T }) => (
  <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-muted">
    {(['confirmed', 'requested', 'pending', 'declined'] as const).map((s) => <span key={s} className="flex items-center gap-1.5"><span className={`stop ${s}`} style={{ zoom: 0.62 }}><i>{s === 'declined' ? <X /> : null}</i></span>{w('ITEM', s, t)}</span>)}
  </span>
);
