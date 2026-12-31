import 'server-only';
import type { Db } from './db';
import { seal, sha256, unseal } from './crypto';

export const MAX_FILE = 4 * 1024 * 1024;
const KINDS: [RegExp, (b: Buffer) => boolean][] = [
  [/^image\/jpeg$/, (b) => b[0] === 0xff && b[1] === 0xd8], [/^image\/png$/, (b) => b.subarray(0, 4).toString('hex') === '89504e47'],
  [/^image\/webp$/, (b) => b.subarray(8, 12).toString() === 'WEBP'], [/^application\/pdf$/, (b) => b.subarray(0, 5).toString() === '%PDF-']
];
/** what the bytes really are, whatever the sender called them: only pictures and PDFs are kept */
export function sniff(b: Buffer): string | null {
  return ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].find((m) => KINDS.some(([r, ok]) => r.test(m) && ok(b))) ?? null;
}
export type Stored = { id: string; name: string; mime: string; size: number };
/** keeps one file: a public picture as it is (hotel photos), anything about a person encrypted */
export async function store(d: Db, agency: string, f: { name: string; data: Buffer; public?: boolean; max?: number }): Promise<Stored | { error: 'type' | 'size' }> {
  if (f.data.length > (f.max ?? MAX_FILE)) return { error: 'size' };
  const mime = sniff(f.data); if (!mime) return { error: 'type' };
  const name = f.name.replace(/[^\p{L}\p{N}._ -]/gu, '').slice(0, 120) || 'file';
  const x = f.public ? { bytes: f.data, iv: null, tag: null } : seal(f.data);
  const r = await d.one<{ id: string }>('insert into travel.files (agency_id, name, mime, size, sha256, public, iv, tag, bytes) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id', [agency, name, mime, f.data.length, sha256(f.data), !!f.public, x.iv, x.tag, x.bytes]);
  return { id: r!.id, name, mime, size: f.data.length };
}
type Row = { id: string; agency_id: string; name: string; mime: string; public: boolean; iv: Buffer | null; tag: Buffer | null; bytes: Buffer };
/** opens a private file and writes down who opened it */
export async function open(d: Db, id: string, user: string | null): Promise<{ name: string; mime: string; data: Buffer } | null> {
  const r = await d.one<Row>('select id, agency_id, name, mime, public, iv, tag, bytes from travel.files where id = $1', [id]);
  if (!r) return null;
  if (!r.public) await d.q('insert into travel.file_access (agency_id, file_id, user_id) values ($1, $2, $3)', [r.agency_id, id, user]);
  return { name: r.name, mime: r.mime, data: r.iv && r.tag ? unseal(r.bytes, r.iv, r.tag) : r.bytes };
}
export async function fromForm(f: File): Promise<{ name: string; data: Buffer }> { return { name: f.name || 'file', data: Buffer.from(await f.arrayBuffer()) }; }
