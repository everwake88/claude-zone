import { Bot, Globe, MessageCircle, QrCode, UserRound, type LucideIcon } from 'lucide-react';

type T = (en: string, vars?: Record<string, string | number>) => string;

// Where an order came from, named the same on every screen
const ASSISTANT: Record<string, string> = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini' };
export const isOnline = (s?: string | null) => s === 'web' || s === 'assistant' || (!!s && s in ASSISTANT);
export const sourceName = (s: string | null | undefined, t: T) =>
  s === 'qr' ? 'QR' : s === 'web' ? t('Online') : s === 'team' ? t('Added by the team') : isOnline(s) ? ASSISTANT[s!] || t('AI assistant') : t('WhatsApp');
export const sourceSentence = (s: string | null | undefined, t: T) =>
  s === 'qr' ? t('Ordered from the QR code') : s === 'web' ? t('Ordered on your online page') : isOnline(s) ? t('Ordered through {who}', { who: ASSISTANT[s!] || t('an AI assistant') }) : '';
export const sourceIcon = (s?: string | null): LucideIcon => (s === 'qr' ? QrCode : s === 'web' ? Globe : s === 'team' ? UserRound : isOnline(s) ? Bot : MessageCircle);

// for a share-of-orders chart: the assistants together, so no more than five parts
export function sourceParts<R extends { source: string; orders: number; revenue: number }>(rows: R[], t: T) {
  const KIND: Record<string, { label: string; color: string }> = {
    whatsapp: { label: t('WhatsApp agent'), color: 'var(--color-gold-ink)' }, qr: { label: t('QR in the branch'), color: 'var(--color-navy-soft)' },
    web: { label: t('Your online page'), color: '#4FBFA8' }, assistant: { label: t('ChatGPT and other assistants'), color: '#9C4A9E' },
    team: { label: t('Added by the team'), color: 'var(--ui-tint-ink-4, #6b7c86)' } };
  const by = new Map<string, { label: string; color: string; orders: number; revenue: number }>();
  for (const r of rows) {
    const k = isOnline(r.source) && r.source !== 'web' ? 'assistant' : r.source;
    const x = by.get(k) || { ...(KIND[k] || { label: r.source, color: 'var(--color-muted)' }), orders: 0, revenue: 0 };
    x.orders += Number(r.orders); x.revenue += Number(r.revenue);
    by.set(k, x);
  }
  return [...by.values()].sort((a, b) => b.orders - a.orders);
}
