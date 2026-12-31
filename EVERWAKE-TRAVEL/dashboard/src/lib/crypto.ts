import 'server-only';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Passports and receipts are stored encrypted (AES-256-GCM). The key lives only on the dashboard's server:
// somebody holding the database alone cannot open a document.
function key(): Buffer {
  const k = process.env.FILE_KEY ?? '';
  if (!/^[0-9a-f]{64}$/i.test(k)) throw new Error('FILE_KEY must be 64 hex characters (openssl rand -hex 32)');
  return Buffer.from(k, 'hex');
}
export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
export function seal(data: Buffer) { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key(), iv); const bytes = Buffer.concat([c.update(data), c.final()]); return { bytes, iv, tag: c.getAuthTag() }; }
export function unseal(bytes: Buffer, iv: Buffer, tag: Buffer): Buffer { const d = createDecipheriv('aes-256-gcm', key(), iv); d.setAuthTag(tag); return Buffer.concat([d.update(bytes), d.final()]); }
/** a short secret (a connector's password, a payment key) as one line of text */
export function sealText(s: string): string { const x = seal(Buffer.from(s, 'utf8')); return `v1.${x.iv.toString('base64url')}.${x.tag.toString('base64url')}.${x.bytes.toString('base64url')}`; }
export function unsealText(s: string | null | undefined): string { if (!s) return ''; const [v, iv, tag, b] = s.split('.'); if (v !== 'v1') return ''; return unseal(Buffer.from(b, 'base64url'), Buffer.from(iv, 'base64url'), Buffer.from(tag, 'base64url')).toString('utf8'); }
const mac = (s: string) => createHmac('sha256', key()).update(s).digest('base64url').slice(0, 32);
export const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
/** a link to one private file that stops working by itself: for the messaging service, which has no sign-in */
export function fileQuery(id: string, minutes: number): string { const e = Math.floor(Date.now() / 60_000) + minutes; return `e=${e}&k=${mac(`${id}:${e}`)}`; }
export function fileQueryOk(id: string, e: string | null, k: string | null): boolean { const n = Number(e); return !!k && Number.isFinite(n) && n >= Math.floor(Date.now() / 60_000) && same(k, mac(`${id}:${n}`)); }
