import 'server-only';
import ExcelJS from 'exceljs';
export type Col = { h: string; k: string; w?: number; n?: 'money' | 'int' | 'date' }; export type Tab = { name: string; cols: Col[]; rows: Record<string, any>[]; sum?: string[]; note?: string };
/** a workbook people can print and send: frozen header, filters, right-to-left in Arabic, totals as formulas */
export async function workbook(tabs: Tab[], ar: boolean): Promise<Buffer> {
  const b = new ExcelJS.Workbook(); b.creator = 'Everwake Travel';
  for (const t of tabs) {
    const s = b.addWorksheet(t.name.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31), { views: [{ state: 'frozen', ySplit: t.note ? 2 : 1, rightToLeft: ar }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } }); if (t.note) { s.addRow([t.note]).font = { bold: true, size: 12 }; }
    const head = s.addRow(t.cols.map((c) => c.h)); head.font = { bold: true, color: { argb: 'FFFFFFFF' } }; head.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B222E' } }; c.alignment = { vertical: 'middle' }; }); head.height = 22; const first = head.number + 1;
    for (const r of t.rows) s.addRow(t.cols.map((c) => { const v = r[c.k]; return v == null ? null : c.n === 'date' ? new Date(typeof v === 'string' && v.length === 10 ? `${v}T00:00:00Z` : v) : typeof v === 'object' && !(v instanceof Date) ? (Array.isArray(v) ? v.join(', ') : JSON.stringify(v)) : v; }));
    t.cols.forEach((c, i) => { const col = s.getColumn(i + 1); col.width = c.w ?? Math.min(38, Math.max(10, c.h.length + 3, ...t.rows.slice(0, 200).map((r) => String(r[c.k] ?? '').length + 2))); if (c.n) col.numFmt = c.n === 'money' ? '#,##0.00' : c.n === 'int' ? '#,##0' : 'yyyy-mm-dd'; });
    if (t.sum?.length && t.rows.length) { const last = first + t.rows.length - 1; const r = s.addRow(t.cols.map((c, i) => (t.sum!.includes(c.k) ? { formula: `SUM(${s.getColumn(i + 1).letter}${first}:${s.getColumn(i + 1).letter}${last})` } : i === 0 ? (ar ? 'الإجمالي' : 'Total') : null))); r.font = { bold: true }; r.eachCell((c) => { c.border = { top: { style: 'thin' } }; }); }
    if (t.rows.length) s.autoFilter = { from: { row: first - 1, column: 1 }, to: { row: first - 1, column: t.cols.length } };
  }
  return Buffer.from(await b.xlsx.writeBuffer());
}
