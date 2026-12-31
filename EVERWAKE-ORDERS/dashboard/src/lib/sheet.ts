import { parseCsv } from './csv-menu';

// A products sheet as any cashier program or Excel writes it: find which column is which, then read it.
export type Col = 'name' | 'name_en' | 'barcode' | 'price' | 'category' | 'unit' | 'quantity' | 'low_at' | 'case_size';
export const COLS: { key: Col; label: string }[] = [
  { key: 'name', label: 'Name' }, { key: 'barcode', label: 'Barcode' }, { key: 'price', label: 'Price' }, { key: 'category', label: 'Section' }, { key: 'quantity', label: 'How many are left' },
  { key: 'unit', label: 'Piece or kilo' }, { key: 'name_en', label: 'Name in English (optional)' }, { key: 'low_at', label: 'Tell me when it reaches' }, { key: 'case_size', label: 'How many in a carton' }];

const HEAD: [Col, RegExp][] = [
  ['barcode', /(barcode|bar code|ean|upc|gtin|باركود|الباركود|كود دولي)/], ['name_en', /(name.*(en|english)|english.*name|(اسم|صنف).*(انجليزي|لاتيني|en))/],
  ['low_at', /(low|min|reorder|حد.*(طلب|ادني|امان)|اقل كميه)/], ['case_size', /(carton|case|pack|كرتون|عبوه|العبوه)/],
  ['price', /(sale.*price|selling|retail|سعر.*(بيع|مستهلك|جمهور|قطاعي))/], ['price', /^(?!.*(cost|buy|purchase|شراء|تكلفه|جمله)).*(price|سعر)/],
  ['quantity', /(qty|quantity|stock|on hand|balance|in stock|كميه|الكميه|رصيد|مخزون|العدد)/], ['category', /(category|section|group|department|قسم|القسم|مجموعه|تصنيف|فئه|التصنيف)/],
  ['unit', /(unit|uom|وحده|الوحده)/], ['name', /(name|description|اسم|البيان|الوصف)/], ['name', /^(?!.*(code|sku|كود|رقم|مسلسل)|(id|no\.?)$).*(product|item|صنف|منتج)/], ['barcode', /(^code$|sku|^كود|الكود)/]];
const flat = (s: string) => s.toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[_\s]+/g, ' ').trim();
const western = (s: string) => s.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.').replace(/٬/g, ',');

export async function readSheet(file: File): Promise<string[][]> {
  const buf = await file.arrayBuffer(), head = new Uint8Array(buf.slice(0, 4));
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    // the sheet with the most rows is the products
    const ws = [...wb.worksheets].sort((a, b) => b.actualRowCount - a.actualRowCount)[0];
    if (!ws) return [];
    const cols = Math.min(ws.columnCount, 40);        // looks through every row: once, not for each cell
    const out: string[][] = [];
    ws.eachRow(row => {
      const r: string[] = [];
      for (let c = 1; c <= cols; c++) {
        const cell = row.getCell(c);
        let v: unknown = cell.value;
        if (v && typeof v === 'object') { const o = v as { result?: unknown; richText?: { text: string }[]; text?: unknown }; v = o.result ?? (o.richText ? o.richText.map(x => x.text).join('') : o.text) ?? ''; }
        r.push(typeof v === 'number' ? (Number.isInteger(v) ? v.toFixed(0) : String(v)) : v == null || typeof v === 'object' ? '' : String(v));
      }
      if (r.some(x => x.trim())) out.push(r);
    });
    return out;
  }
  // an old .xls file starts with these bytes
  if (head[0] === 0xd0 && head[1] === 0xcf) throw new Error('This is an old Excel file. Open it in Excel, choose Save as, pick “Excel Workbook (.xlsx)”, then try again.');
  let text: string;
  try { text = new TextDecoder(head[0] === 0xff && head[1] === 0xfe ? 'utf-16le' : 'utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('windows-1256').decode(buf); }
  const first = text.split(/\r?\n/, 1)[0], comma = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  return parseCsv(text, comma);
}

// names have letters in them: a column of numbers is a code, whatever its title says
const worded = (rows: string[][], h: number, i: number) => { const x = rows.slice(h + 1, h + 31).map(r => r[i] || '').filter(v => v.trim()); return !x.length || x.filter(v => /\p{L}{2}/u.test(v)).length * 2 >= x.length; };

// the header is the first row that names at least the product and one more column
export function guess(rows: string[][]): { head: number; map: Partial<Record<Col, number>> } {
  for (let h = 0; h < Math.min(rows.length, 12); h++) {
    const map: Partial<Record<Col, number>> = {}, taken = new Set<number>();
    for (const [col, re] of HEAD) if (map[col] == null) {
      const at = rows[h].findIndex((x, i) => !taken.has(i) && x.trim().length < 40 && re.test(flat(x)) && (col !== 'name' || worded(rows, h, i)));
      if (at >= 0) { map[col] = at; taken.add(at); }
    }
    if (map.name != null && Object.keys(map).length > 1) return { head: h, map };
  }
  return { head: 0, map: {} };
}

const num = (s: string | undefined) => { const x = western(s || '').replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.').match(/-?\d+(\.\d+)?/); return x ? Number(x[0]) : null; };
export interface Row { name: string; name_en: string; barcode: string; category: string; price: number | null; unit: 'piece' | 'kg' | null; quantity: number | null; low_at: number | null; case_size: number | null }
export function toRows(rows: string[][], head: number, map: Partial<Record<Col, number>>): Row[] {
  const get = (r: string[], c: Col) => (map[c] == null ? '' : (r[map[c]!] || '').trim());
  return rows.slice(head + 1).map(r => {
    const unit = flat(get(r, 'unit')), price = num(get(r, 'price')), q = num(get(r, 'quantity')), low = num(get(r, 'low_at')), box = num(get(r, 'case_size'));
    return { name: get(r, 'name'), name_en: get(r, 'name_en'), barcode: western(get(r, 'barcode')).replace(/\.0+$/, ''), category: get(r, 'category'), price: price != null && price >= 0 ? price : null,
      unit: !unit ? null : /(kg|kilo|كيلو|كجم|ك ج|وزن|weight)/.test(unit) ? 'kg' as const : 'piece' as const, quantity: q == null ? null : Math.max(0, q), low_at: low != null && low >= 0 ? low : null, case_size: box != null && box > 1 ? Math.round(box) : null };
  }).filter(r => r.name);
}
export const TEMPLATE = '\ufeffاسم الصنف,الباركود,سعر البيع,القسم,الكمية,الوحدة,العدد في الكرتونة\nلبن كامل الدسم 1 لتر,6221234567890,48,ألبان وأجبان,24,قطعة,12\nجبنة رومي,,320,ألبان وأجبان,6.5,كيلو,\n';
