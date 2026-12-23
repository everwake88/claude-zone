import 'server-only';
import { Client } from 'pg';
import ExcelJS from 'exceljs';
import { assertPublicHost, readCapped, safeFetch } from '@/lib/net';
import { at, parseCsv, table, type Mapping, type Row } from './shape';

export type Source = { read(m: Mapping, max: number): Promise<Row[]>; test(): Promise<string>; columns(source: string): Promise<{ name: string; label: string; sample?: string }[]>; push?(entity: string, p: Row): Promise<string | null>; close?(): Promise<void> };
type Config = Record<string, any>;
const MAX = 20 * 1024 * 1024;

/** an uploaded or linked spreadsheet: the first sheet that has rows */
export async function readSheet(data: Buffer): Promise<{ headers: string[]; rows: Row[] }> {
  if (data[0] === 0x50 && data[1] === 0x4b) {
    const b = new ExcelJS.Workbook(); await b.xlsx.load(data as unknown as ArrayBuffer).catch(() => { throw new Error('This Excel file could not be opened'); }); let best: unknown[][] = [];
    b.eachSheet((s) => { if (s.state !== 'visible' || best.length) return; const g: unknown[][] = []; s.eachRow({ includeEmpty: false }, (r) => { if (g.length > 20_000) return; const row: unknown[] & { line?: number } = []; row.line = r.number; for (let c = 1; c <= Math.min(s.columnCount, 60); c++) row.push(cell(r.getCell(c).value)); g.push(row); }); if (g.length > 1) best = g; });
    return table(best);
  }
  if (data[0] === 0xd0 && data[1] === 0xcf) throw new Error('This is the old .xls format: save it as .xlsx or CSV first');
  let text = data.toString('utf8'); if (text.includes('\ufffd')) text = new TextDecoder('windows-1256').decode(data);   // Excel in Arabic saves CSV in the Windows alphabet
  return table(parseCsv(text));
}
function cell(v: ExcelJS.CellValue): unknown { if (v == null) return null; if (v instanceof Date) return v; if (typeof v === 'object') { const o = v as any; if ('result' in o) return cell(o.result); if ('richText' in o) return o.richText.map((x: any) => x.text).join(''); if ('text' in o) return typeof o.text === 'object' ? cell(o.text) : o.text; if ('error' in o) return null; return null; } return v; }
/** a Google Sheets address as people copy it, turned into its download */
export function sheetUrl(url: string): string { const k = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)/.exec(url); if (!k || /\/(export|pub)\b/.test(url)) return url; const gid = /[#&?]gid=(\d+)/.exec(url)?.[1]; return `https://docs.google.com/spreadsheets/d/${k[1]}/export?format=csv${gid ? `&gid=${gid}` : ''}`; }
function sheet(c: Config): Source {
  // each kind of data may have its own tab or file; the connector's own address is used when a line names none
  const got = new Map<string, Promise<{ headers: string[]; rows: Row[] }>>(); const load = (s: string) => { const u = sheetUrl(/^https:/.test(s) ? s : c.url ?? ''); if (!u) throw new Error('No link to the sheet'); if (!got.has(u)) got.set(u, (async () => { const r = await safeFetch(u, {}, 25_000); if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'The sheet is private: share it as “anyone with the link can view”' : `The sheet answered ${r.status}`); const b = await readCapped(r, MAX); if (/^\s*<(!doctype|html)/i.test(b.subarray(0, 200).toString())) throw new Error('The link opens a web page, not a sheet: share it as “anyone with the link can view”'); return readSheet(b); })()); return got.get(u)!; };
  return { async read(m, max) { return (await load(m.source)).rows.slice(0, max); }, async test() { const x = await load(''); return `${x.rows.length} rows, ${x.headers.length} columns`; }, async columns(s) { const x = await load(s); return x.headers.map((h) => ({ name: h, label: h, sample: String(x.rows.find((r) => r[h] != null)?.[h] ?? '').slice(0, 60) })); } };
}

function odoo(c: Config, secret: string): Source {
  const base = String(c.url ?? '').replace(/\/+$/, '').replace(/\/(web|odoo)(\/.*)?$/, ''); let uid: number | null = null;
  async function rpc(service: string, method: string, args: unknown[]): Promise<any> {
    const r = await safeFetch(`${base}/jsonrpc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'call', id: 1, params: { service, method, args } }) }, 30_000); if (!r.ok) throw new Error(`Odoo answered ${r.status}`);
    const j = JSON.parse((await readCapped(r, MAX)).toString('utf8')) as any; if (j.error) { const e = j.error.data ?? {}; throw new Error(`Odoo: ${String(e.message || j.error.message || 'refused').split('\n').filter(Boolean).pop()!.slice(0, 220)}`); } return j.result;
  }
  const login = async () => { if (uid) return uid; if (!base || !c.db || !c.username || !secret) throw new Error('Fill in the address, database, user and API key'); uid = await rpc('common', 'login', [c.db, c.username, secret]); if (!uid) { uid = null; throw new Error('Odoo refused the user or the API key'); } return uid; };
  const kw = async (model: string, method: string, args: unknown[], opts: Row = {}) => rpc('object', 'execute_kw', [c.db, await login(), secret, model, method, args, opts]);
  const product = async () => { if (c.product_id) return Number(c.product_id); const f = await kw('product.product', 'search', [[['default_code', '=', 'EVERWAKE-TRAVEL']]], { limit: 1 }); if (f[0]) return f[0]; return kw('product.product', 'create', [{ name: 'Travel service', default_code: 'EVERWAKE-TRAVEL', type: 'service', list_price: 0 }]); };
  const currency = async (code: unknown) => (await kw('res.currency', 'search', [[['name', '=', String(code ?? '')]]], { limit: 1 }))[0] ?? null; const phone = (p: unknown) => (p ? `+${p}` : false);
  // a customer they already have is used, not doubled
  const partner = async (p: { ext?: unknown; name?: unknown; phone?: unknown; email?: unknown }): Promise<number> => { if (p.ext) return Number(p.ext); const tail = String(p.phone ?? '').slice(-9); if (tail.length === 9) { const spaced = `%${tail.split('').join('%')}`; const f = await kw('res.partner', 'search', [[['phone', '=ilike', spaced]]], { limit: 1 }); if (f[0]) return f[0]; } if (p.email) { const f = await kw('res.partner', 'search', [[['email', '=ilike', String(p.email)]]], { limit: 1 }); if (f[0]) return f[0]; } return kw('res.partner', 'create', [{ name: p.name || phone(p.phone) || 'Customer', phone: phone(p.phone), email: p.email || false }]); };
  return {
    async read(m, max) {
      const names = [...new Set(Object.values(m.fields).filter((p) => p && !p.startsWith('=')).map((p) => p.split(/[.[]/)[0]))]; const out: Row[] = [];
      for (let offset = 0; out.length < max; offset += 500) { const page = await kw(m.source, 'search_read', [m.filter ?? []], { fields: names, limit: 500, offset, order: 'id', context: { active_test: false } }) as Row[]; out.push(...page); if (page.length < 500) break; }
      return out.slice(0, max);
    },
    async test() { const v = await rpc('common', 'version', []); await login(); return `Odoo ${v?.server_version ?? ''}`.trim(); },
    async columns(s) { const f = await kw(s, 'fields_get', [], { attributes: ['string', 'type'] }) as Record<string, { string: string; type: string }>; return Object.entries(f).filter(([, x]) => !['binary', 'html', 'one2many', 'many2many'].includes(x.type)).map(([name, x]) => ({ name, label: x.string })).sort((a, b) => a.label.localeCompare(b.label)); },
    async push(entity, p) {
      if (entity === 'customer') { if (p.ext_id && p.ext_source === c.__id) { await kw('res.partner', 'write', [[Number(p.ext_id)], { phone: phone(p.phone), ...(p.email ? { email: p.email } : {}) }]); return String(p.ext_id); } return String(await partner({ name: p.name, phone: p.phone, email: p.email })); }
      const who = () => partner({ ext: p.customer_ext_source === c.__id ? p.customer_ext_id : null, name: p.customer, phone: p.phone, email: p.email });
      if (entity === 'lead') { const old = await kw('crm.lead', 'search', [[['referred', '=', `Everwake ${p.id}`]]], { limit: 1 }); const v = { name: p.title || `Trip for ${p.customer}`, expected_revenue: Number(p.budget ?? 0), referred: `Everwake ${p.id}`, description: [p.destination, p.start_date, p.nights && `${p.nights} nights`, p.adults && `${p.adults} adults`, p.children && `${p.children} children`].filter(Boolean).join(', ') }; if (old[0]) { await kw('crm.lead', 'write', [[old[0]], v]); return String(old[0]); } return String(await kw('crm.lead', 'create', [{ ...v, partner_id: await who(), type: 'opportunity' }])); }
      if (entity === 'booking') {
        const old = p.ext_id && p.ext_source === c.__id ? Number(p.ext_id) : (await kw('sale.order', 'search', [[['client_order_ref', '=', p.number]]], { limit: 1 }))[0]; if (old) { if (p.status === 'cancelled') await kw('sale.order', 'action_cancel', [[old]]).catch(() => null); return String(old); } if (p.status === 'cancelled') return null;
        const pid = await product(), cur = await currency(p.currency), list = (p.lines as Row[] | null) ?? []; const lists = cur ? await kw('product.pricelist', 'search', [[['currency_id', '=', cur]]], { limit: 1 }) : []; const lines = list.map((l) => [0, 0, { product_id: pid, name: [l.title, l.start_date].filter(Boolean).join(' · '), product_uom_qty: Number(l.qty ?? 1) || 1, price_unit: Number(l.price ?? 0) }]); const sum = list.reduce((a, l) => a + Number(l.price ?? 0) * (Number(l.qty ?? 1) || 1), 0), gap = Math.round((Number(p.total ?? 0) - sum) * 100) / 100; if (Math.abs(gap) >= 0.01) lines.push([0, 0, { product_id: pid, name: gap < 0 ? 'Discount' : 'Other services', product_uom_qty: 1, price_unit: gap }]);
        return String(await kw('sale.order', 'create', [{ partner_id: await who(), client_order_ref: p.number, origin: 'Everwake Travel', note: `${p.title} (${p.start_date} – ${p.end_date})`, ...(lists[0] ? { pricelist_id: lists[0] } : {}), order_line: lines }]));
      }
      if (entity === 'payment') { if (!p.booking) return null; const order = (p.booking_ext_source === c.__id ? p.booking_ext_id : null) ?? (await kw('sale.order', 'search', [[['client_order_ref', '=', p.booking]]], { limit: 1 }))[0]; if (!order) throw new Error('The booking is not in Odoo yet'); await kw('sale.order', 'message_post', [[Number(order)]], { body: `Everwake: ${p.direction === 'in' ? 'received' : 'paid'} ${p.amount} ${p.currency} by ${p.method}${p.reference ? `, reference ${p.reference}` : ''}` }); return null; }
      return null;
    }
  };
}

function rest(c: Config, secret: string): Source {
  const base = String(c.base_url ?? '').replace(/\/+$/, ''); const head = (): Record<string, string> => ({ Accept: 'application/json', ...(secret ? { [c.header || 'Authorization']: c.header && c.header !== 'Authorization' ? secret : /^(bearer|basic|token) /i.test(secret) ? secret : `Bearer ${secret}` } : {}) });
  const url = (p: string) => { if (!base) throw new Error('Fill in the address'); const u = new URL(base + (p.startsWith('/') || p.startsWith('?') || !p ? p : `/${p}`)); if (u.origin !== new URL(base).origin) throw new Error('The path must stay on the same address'); return u; };
  const get = async (u: URL) => { const r = await safeFetch(u.toString(), { headers: head() }, 30_000); if (!r.ok) throw new Error(`${u.pathname} answered ${r.status}`); try { return JSON.parse((await readCapped(r, MAX)).toString('utf8')) as unknown; } catch { throw new Error(`${u.pathname} did not answer with JSON`); } };
  const list = (j: unknown, path?: string): Row[] => { const v = path ? at(j as Row, path) : Array.isArray(j) ? j : Object.values((j ?? {}) as Row).find(Array.isArray); if (!Array.isArray(v)) throw new Error('No list was found in the answer: name the field that holds it'); return v as Row[]; };
  return {
    async read(m, max) { const out: Row[] = []; for (let page = 1; out.length < max; page++) { const u = url(m.source); if (c.page_param) { u.searchParams.set(c.page_param, String(page)); if (c.size_param) u.searchParams.set(c.size_param, '200'); } const rows = list(await get(u), m.list); out.push(...rows); if (!c.page_param || !rows.length || (c.size_param && rows.length < 200) || page > 200) break; } return out.slice(0, max); },
    async test() { const r = await safeFetch(url(c.test_path ?? '').toString(), { headers: head() }, 15_000); await readCapped(r, MAX).catch(() => null); if (!r.ok) throw new Error(`The address answered ${r.status}`); return `answered ${r.status}`; },
    async columns(s) { const [first] = list(await get(url(s)), undefined); const out: { name: string; label: string; sample: string }[] = []; const walk = (o: Row, p: string) => { for (const [k, v] of Object.entries(o ?? {})) { const n = p ? `${p}.${k}` : k; if (v && typeof v === 'object' && !Array.isArray(v)) { if (n.split('.').length < 4) walk(v as Row, n); } else out.push({ name: n, label: n, sample: String(Array.isArray(v) ? v.join(', ') : v ?? '').slice(0, 60) }); } }; if (first) walk(first, ''); return out; },
    ...(c.push && Object.keys(c.push).length ? { async push(entity: string, p: Row) { const path = c.push[entity]; if (!path) return null; const r = await safeFetch(url(path).toString(), { method: 'POST', headers: { ...head(), 'Content-Type': 'application/json', 'Idempotency-Key': `${entity}-${p.id}` }, body: JSON.stringify(p) }, 20_000); const b = (await readCapped(r, 200_000)).toString('utf8'); if (!r.ok) throw new Error(`${path} answered ${r.status}: ${b.slice(0, 160)}`); try { const j = JSON.parse(b); const id = j?.id ?? j?.data?.id; return id == null ? null : String(id); } catch { return null; } } } : {})
  };
}

/** their database, read only: one SELECT per kind of data, inside a transaction that cannot write */
function postgres(secret: string): Source {
  let c: Client | null = null;
  const open = async () => { if (c) return c; let u: URL; try { u = new URL(secret); } catch { throw new Error('The connection address should look like postgres://user:password@host:5432/database'); } if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error('Only PostgreSQL addresses are allowed'); await assertPublicHost(u.hostname); const mode = u.searchParams.get('sslmode'); u.searchParams.delete('sslmode'); const k = new Client({ connectionString: u.toString(), ssl: mode === 'disable' ? false : { rejectUnauthorized: mode !== 'no-verify' }, connectionTimeoutMillis: 10_000, statement_timeout: 25_000 }); await k.connect().catch((e: Error & { code?: string }) => { throw new Error(/self.signed|certificate/i.test(e.message) ? 'The database’s certificate is not issued by a known authority. Fix the certificate, or add ?sslmode=no-verify to the address to accept it as it is' : e.message); }); await k.query('begin read only'); c = k; return k; };
  const safe = (sql: string) => { const s = sql.trim().replace(/;\s*$/, ''); if (/^[\w."]+$/.test(s)) return `select * from ${s}`; if (!/^(select|with)\b/i.test(s) || s.includes(';')) throw new Error('Write one SELECT, or the name of a table'); return s; };
  return { async read(m, max) { return (await (await open()).query(`select * from (${safe(m.source)}) x limit ${Number(max)}`)).rows; }, async test() { const r = await (await open()).query(`select current_database() as d, split_part(version(), ' ', 2) as v`); return `PostgreSQL ${r.rows[0].v}, ${r.rows[0].d}`; }, async columns(s) { const r = await (await open()).query(`select * from (${safe(s)}) x limit 1`); return r.fields.map((f) => ({ name: f.name, label: f.name, sample: String(r.rows[0]?.[f.name] ?? '').slice(0, 60) })); }, async close() { await c?.query('rollback').catch(() => {}); await c?.end().catch(() => {}); c = null; } };
}
export function open(kind: string, id: string, config: Config, secret: string): Source { const c = { ...config, __id: id }; if (kind === 'odoo') return odoo(c, secret); if (kind === 'rest') return rest(c, secret); if (kind === 'postgres') return postgres(secret); if (kind === 'sheet') return sheet(c); throw new Error(`Nothing to read from ${kind}`); }
