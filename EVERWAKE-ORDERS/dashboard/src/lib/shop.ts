import { useMemo } from 'react';

// A supermarket's stock and sales (021): what the database's functions return, and the small things
// every page about them shares.

export type ShelfState = 'new' | 'out' | 'low' | 'ok';            // new = nobody has counted it yet
export interface ShelfItem {
  id: string; code: string; name_ar: string; name_en?: string; cat?: string; unit: string; price?: number;
  barcodes?: string[]; low_at?: number; case?: number; photo?: string; off?: boolean;
  left?: number; at?: Record<string, number>; under?: boolean; state: ShelfState; sold?: number; last_in?: string; order?: number;
}
export interface Program { provider: 'foodics' | 'odoo' | 'loyverse'; name: string | null; last_ok_at: string | null; last_error: string | null }
export interface Board { settings: { low_at: number; cover_days: number; cashier: 'everwake' | 'program' }; days: number; program: Program | null; items: ShelfItem[] }
export interface StockDoc {
  id: number; kind: 'delivery' | 'waste'; at: string; branch_id: string; supplier: string | null; note: string | null; total_cost: number | null;
  undone: boolean; can_undo: boolean; by: string | null; lines: { name_ar: string; name_en: string | null; unit: string; qty: number }[];
}
export type MoveKind = 'order' | 'order_back' | 'till' | 'till_back' | 'pos' | 'pos_in' | 'delivery' | 'count' | 'waste';
export interface Move { id: number; at: string; kind: MoveKind; qty: number; left: number | null; branch_id: string; order_no: string | null; supplier: string | null; note: string | null; undone: boolean; by: string | null }
export type StockKind = 'delivery' | 'count' | 'waste';

export const PROGRAM: Record<Program['provider'], string> = { foodics: 'Foodics', odoo: 'Odoo', loyverse: 'Loyverse' };
// Odoo and Loyverse tell us how many are left, so counting and deliveries are entered there. Foodics only tells what was sold.
export const countsThere = (p: Program | null | undefined) => p?.provider === 'odoo' || p?.provider === 'loyverse';

// a stock change happened on this page: the number beside "Stock" in the menu reads itself again
export const stockChanged = () => window.dispatchEvent(new Event('ew-stock'));

// letters people type differently count as the same one: أ إ آ ا, ة ه, ى ي, and no vowel marks
export const plain = (s: string) => s.toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\s+/g, ' ').trim();
// a barcode as it is stored (everwake.norm_barcode): digits and letters only, and a 12-digit one written as 13
export const barcode = (s: string) => {
  const x = s.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[^0-9A-Za-z-]/g, '').toUpperCase();
  return /^\d{12}$/.test(x) ? `0${x}` : x;
};

export interface Findable { name_ar?: string; name?: string; name_en?: string | null; code: string; barcodes?: string[] }
// search over thousands of products as you type. Every word must start a word of the name (بيض finds eggs, not white
// sugar: سكر أبيض), with or without its ال; when nothing starts with it, anywhere in the name counts. A number is a barcode or a code
export function useSearch<T extends Findable>(items: T[] | undefined, q: string): T[] {
  const index = useMemo(() => (items || []).map(i => ({ i, text: ` ${plain(`${i.name_ar || i.name || ''} ${i.name_en || ''}`)}` })), [items]);
  return useMemo(() => {
    const words = plain(q).split(' ').filter(Boolean);
    if (!words.length) return items || [];
    const number = barcode(q);
    const coded = (i: T) => /\d/.test(number) && (i.code === number || !!i.barcodes?.some(b => b.includes(number)));
    const start = (text: string, w: string) => text.includes(` ${w}`) || text.includes(` ال${w}`) || (w.length > 3 && w.startsWith('ال') && text.includes(` ${w.slice(2)}`));
    const exact = index.filter(({ i, text }) => words.every(w => start(text, w)) || coded(i));
    return (exact.length ? exact : index.filter(({ text }) => words.every(w => text.includes(w))))
      // a word that starts the name comes before one in the middle of it
      .sort((a, b) => Number(b.text.startsWith(` ${words[0]}`)) - Number(a.text.startsWith(` ${words[0]}`))).map(x => x.i);
  }, [index, items, q]);
}
// the product a scanned barcode belongs to (scanners differ on a leading zero)
export function byBarcode<T extends { barcodes?: string[] }>(items: T[] | undefined) {
  const map = new Map<string, T>();
  for (const i of items || []) for (const b of i.barcodes || []) { map.set(b, i); if (/^0+\d{8,}$/.test(b)) map.set(b.replace(/^0+/, ''), i); }
  return (raw: string): T | undefined => { const c = barcode(raw); return c ? map.get(c) || map.get(c.replace(/^0+/, '')) : undefined; };
}
const round = (n: number) => Math.round(n * 1000) / 1000;
// "24", "1.5 kg": a quantity with its unit when it is weighed
export const amount = (n: number, unit: string, t: (k: string, v?: Record<string, string | number>) => string) => unit === 'kg' ? t('{q} kg', { q: round(n) }) : String(round(n));
export const uid = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
