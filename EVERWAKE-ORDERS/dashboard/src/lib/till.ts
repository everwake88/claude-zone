import type { CartRequestLine, PricingContext } from './pricing';

// The till (021): what the shop sells at this branch, and its basket priced the way the ordering page prices one.
export interface TillItem { id: string; code: string; name: string; name_en?: string; price?: number; unit: string; category_id?: string; barcodes?: string[]; left?: number; photo?: string }
export interface TillCatalog { vat_percent: number | null; timezone: string; offers: Record<string, unknown>[]; items: TillItem[] }
export interface TillSale { id: number; at: string; total: number; paid_by: 'cash' | 'card'; voided: boolean; by: string | null; can_void: boolean; lines: { name: string; quantity: number; unit: string; line_total: number }[] }
export interface TillDay { count: number; total: number; cash: number; card: number; sales: TillSale[] }
export interface TillRequest { tenant: string; branch: string; ref: string; paid_by: 'cash' | 'card'; total: number; lines: CartRequestLine[] }

export function tillContext(c: TillCatalog, tenant: string, branch: string): PricingContext {
  return {
    ok: true, tenant_id: tenant, branch_id: branch, branch_state: 'open', timezone: c.timezone, vat_percent: c.vat_percent, currency: '', choices: null, table: null,
    offers: c.offers, orders_count: 1, kind: 'supermarket',
    // the product is in the cashier's hand: the till never refuses it over the number written in the stock
    stock: null,
    items: Object.fromEntries(c.items.map(i => [i.code, { id: i.id, name: i.name, price: i.price ?? null, unit: i.unit, qty_step: i.unit === 'kg' ? 0.001 : null, min_qty: null,
      category_id: i.category_id || null, orderable: true, available: true, sold_out_until: null }]))
  };
}
