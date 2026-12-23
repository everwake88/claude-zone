import 'server-only';
import { forAgency } from './db';
import { transcribe, aiOn } from './ai';
import { store, sniff, open as openFile } from './files';
import { readPicture } from './reading';
import { fileReading, shown } from './filing';
import { fetchMedia, type Line } from './evolution';
import { readCapped, safeFetch } from './net';
import { translator, type Lang } from './i18n';
// Voice notes, pictures and files from any channel, understood before the agent answers: n8n waits for this (90 s at most).
export type Incoming = { external_id: string; message_id: number; caption?: string; kind: 'voice' | 'image' | 'document'; mime?: string; file_name?: string; media_id?: string; url?: string; seconds?: number | null };
type Chan = { provider: string; config: Record<string, string> };
const MAX = 16 * 1024 * 1024; const GRAPH = 'https://graph.facebook.com/v23.0';
const META = /(^|\.)(facebook\.com|fbcdn\.net|fbsbx\.com|cdninstagram\.com|whatsapp\.net)$/;

async function bytes(agency: string, ch: Chan, f: Incoming): Promise<{ data: Buffer; mime: string }> {
  const need = (r: Response) => { if (!r.ok) throw new Error(`the channel answered ${r.status}`); return r; };
  if (ch.provider === 'evolution') return fetchMedia(ch.config as Line, f.external_id);
  if (ch.provider === 'cloud') {
    const auth = { Authorization: `Bearer ${ch.config.token}` }; if (!/^\d+$/.test(f.media_id ?? '')) throw new Error('no media number');
    const m = (await need(await safeFetch(`${GRAPH}/${f.media_id}`, { headers: auth })).json()) as { url: string; mime_type?: string }; if (!META.test(new URL(m.url).hostname)) throw new Error('not a Meta address');   // the token goes to Meta and nowhere else
    return { data: await readCapped(need(await safeFetch(m.url, { headers: auth }, 40_000)), MAX), mime: m.mime_type ?? f.mime ?? '' };
  }
  if (ch.provider === 'meta') { const u = new URL(f.url ?? ''); if (!META.test(u.hostname)) throw new Error('not a Meta address'); const r = need(await safeFetch(u.toString(), {}, 40_000)); return { data: await readCapped(r, MAX), mime: r.headers.get('content-type') ?? f.mime ?? '' }; }
  throw new Error('this channel carries no files');
}
async function one(agency: string, conv: { id: string; customer_id: string; lang: Lang }, ch: Chan, f: Incoming): Promise<boolean> {
  const t = translator(conv.lang); const caption = (f.caption ?? '').slice(0, 2000);
  const write = (text: string, media?: object) => forAgency(agency, (d) => d.q('select travel.media_understood(id, $3, $4) from travel.messages where id = $1 and conversation_id = $2', [f.message_id, conv.id, text, media ? JSON.stringify(media) : null]));
  // the website chat: the dashboard already keeps the file; its number is only good for this agency and this hour
  const kept = ch.provider === 'web' ? await forAgency(agency, async (d) => ((await d.one(`select 1 from travel.files where id = $1::uuid and not public and created_at > now() - interval '1 hour'`, [f.media_id])) ? openFile(d, f.media_id!, null) : null)) : null;
  if (ch.provider === 'web' && !kept) throw new Error('no such file');
  const got = kept ? { data: kept.data, mime: kept.mime } : await bytes(agency, ch, f);
  if (f.kind === 'voice') { const said = await transcribe(agency, conv.id, got.data, (f.mime || got.mime).split(';')[0], f.seconds ?? undefined); if (!said) return false; await write(`[voice note: «${said.slice(0, 6000)}»]`); return true; }
  const mime = sniff(got.data); const name = (f.file_name || (f.kind === 'image' ? 'photo' : 'file')).slice(0, 120);
  if (!mime) { await write([`[file: ${name} (${t('a type that cannot be read here: ask for a picture or a PDF', 'نوع لا يمكن قراءته هنا: اطلب صورة أو PDF')})]`, caption].filter(Boolean).join('\n')); return true; }
  const file = kept ? { id: f.media_id! } : await forAgency(agency, (d) => store(d, agency, { name, data: got.data, max: MAX })); if ('error' in file) throw new Error(file.error);
  const media = { file_id: file.id, name, mime }; let r; try { if (!aiOn()) throw new Error('OPENAI_API_KEY is not set'); r = await readPicture(agency, conv.id, { name, mime, data: got.data }, caption, conv.lang); }
  catch (e) {
    // nobody could read it: the team still gets the picture, and is told to look
    await forAgency(agency, async (d) => { await d.q('update travel.messages set media = $2 where id = $1', [f.message_id, JSON.stringify(media)]); await d.q(`select travel.add_task($1, 'documents', $2, '', $3, now() + interval '4 hours')`, [agency, 'Look at a file the agent could not read', JSON.stringify({ customer_id: conv.customer_id, conversation_id: conv.id })]); }); throw e;
  }
  const read = r; await forAgency(agency, async (d) => { const note = await fileReading(d, { agency, customer: conv.customer_id, conversation: conv.id, file: file.id }, read, conv.lang, t); await d.q('select travel.media_understood($1, $2, $3)', [f.message_id, shown(f.kind, name, read, note, caption), JSON.stringify(media)]); });
  return true;
}
/** each file on its own: one that cannot be opened keeps its mark, and the agent asks for it again */
export async function understand(agency: string, conversation: string, channel: string, files: Incoming[]): Promise<number> {
  const x = await forAgency(agency, async (d) => ({
    conv: await d.one<{ id: string; customer_id: string; lang: Lang }>(`select c.id, c.customer_id, coalesce(k.lang, 'ar') as lang from travel.conversations c join travel.customers k on k.id = c.customer_id where c.id = $1 and c.channel_id = $2`, [conversation, channel]),
    ch: await d.one<Chan>('select provider, config from travel.channels where id = $1', [channel]) }));
  if (!x.conv || !x.ch) return 0; const { conv, ch } = x;
  const r = await Promise.allSettled(files.slice(0, 8).map((f) => one(agency, conv, ch, f))); for (const y of r) if (y.status === 'rejected') console.error('media:', (y.reason as Error)?.message);
  return r.filter((y) => y.status === 'fulfilled' && y.value).length;
}
