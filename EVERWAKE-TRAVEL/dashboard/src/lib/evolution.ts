import 'server-only';
import { safeFetch } from './net';
// The agency's own WhatsApp line on an Evolution API server: is it connected, show the code to scan, point it at the engine.
export type Line = { base_url?: string; instance?: string; api_key?: string };
async function call(c: Line, method: 'GET' | 'POST', path: string, body?: unknown): Promise<any> {
  if (!c.base_url || !c.instance || !c.api_key) throw new Error('Fill in the server address, the instance name and the API key first');
  const r = await safeFetch(`${c.base_url.replace(/\/+$/, '')}${path}`, { method, headers: { apikey: c.api_key, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, 20_000);
  const j = await r.json().catch(() => ({})) as any; if (!r.ok) throw new Error(String(j?.response?.message ?? j?.message ?? `The server answered ${r.status}`).slice(0, 200)); return j;
}
const name = (c: Line) => encodeURIComponent(c.instance ?? '');
export async function lineState(c: Line): Promise<string> { const r = await call(c, 'GET', `/instance/connectionState/${name(c)}`); return r?.instance?.state ?? r?.state ?? 'unknown'; }
/** the instance is opened on the server the first time, so nobody has to use its own admin page */
export async function lineCode(c: Line): Promise<{ qr: string | null; code: string | null; state: string | null }> {
  let r = await call(c, 'GET', `/instance/connect/${name(c)}`).catch(async (e: Error) => { if (!/not exist|not found|404/i.test(e.message)) throw e; return call(c, 'POST', '/instance/create', { instanceName: c.instance, integration: 'WHATSAPP-BAILEYS', qrcode: true }); });
  if (r?.qrcode) r = { ...r, ...r.qrcode }; const qr = typeof r?.base64 === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(r.base64) ? r.base64 : null; return { qr, code: r?.pairingCode ?? null, state: r?.instance?.state ?? null };
}
export const setWebhook = (c: Line, url: string) => call(c, 'POST', `/webhook/set/${name(c)}`, { webhook: { enabled: true, url, byEvents: false, base64: false, events: ['MESSAGES_UPSERT', 'SEND_MESSAGE', 'CONNECTION_UPDATE'] } });
/** a voice note, picture or file somebody sent: WhatsApp keeps it encrypted, so the server hands over the opened copy */
export async function fetchMedia(c: Line, id: string): Promise<{ data: Buffer; mime: string }> {
  const r = await call(c, 'POST', `/chat/getBase64FromMediaMessage/${name(c)}`, { message: { key: { id } }, convertToMp4: false }); const b = typeof r?.base64 === 'string' ? Buffer.from(r.base64.replace(/^data:[^,]*,/, ''), 'base64') : null;
  if (!b?.length) throw new Error('the server sent no file'); if (b.length > 16 * 1024 * 1024) throw new Error('That file is too large'); return { data: b, mime: String(r.mimetype ?? '') };
}
