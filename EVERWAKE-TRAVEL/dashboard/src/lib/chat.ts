import 'server-only';
import { asSystem, forAgency, forPublic } from './db';
import { toAgent } from './engine';
import { transcribe } from './ai';
import { store } from './files';
import { understand } from './media';
import type { Lang } from './i18n';
export type ChatLine = { id: number; by: 'me' | 'agent' | 'staff' | 'system'; kind: string; text: string; ext?: string | null; at: string; file?: string | null; file_name?: string | null };
export type ChatView = { channel: string; agency_id: string; agency: { name: string; name_ar: string; profile: Record<string, any> }; agent: string; agent_ar: string; origins: string[]; agent_on: boolean; timezone: string; sells: string[]; mode: 'ai' | 'human' | null; person: string | null; busy: boolean; messages: ChatLine[] };
export const VISITOR = /^[0-9a-f]{32}$/; export const CHANNEL = /^[\w-]{8,100}$/;
export const chat = (token: string, visitor = '', after = 0) => forPublic((d) => d.val<ChatView | null>('select travel.chat_view($1, $2, $3)', [token, visitor, after]));
/** may this website show the bubble? With no list yet, any may: an agency tries it before it fills in its address */
export const mayShow = (v: ChatView, origin: string | null | undefined) => { if (!v.origins.length || !origin) return true; try { return v.origins.includes(new URL(origin).origin); } catch { return false; } };

type Said = { visitor: string; id: string; name: string; lang: Lang; text: string; file?: { name: string; data: Buffer; voice?: boolean; mime?: string; seconds?: number } };
/** One message from the page. The agent's engine takes it; when it cannot be reached the message still lands in the inbox and the team is told. */
export async function say(token: string, v: ChatView, m: Said): Promise<{ ok: true; by: 'agent' | 'team' } | { ok: false; why: 'type' | 'size' | 'voice' }> {
  let text = m.text; let kind = 'text'; let file: { id: string; name: string; mime: string } | null = null;
  if (m.file?.voice) { kind = 'voice'; try { const said = await transcribe(v.agency_id, null, m.file.data, m.file.mime ?? 'audio/webm', m.file.seconds); if (!said) return { ok: false, why: 'voice' }; text = `[voice note: «${said.slice(0, 6000)}»]`; } catch { return { ok: false, why: 'voice' }; } }
  else if (m.file) { const s = await forAgency(v.agency_id, (d) => store(d, v.agency_id, m.file!)); if ('error' in s) return { ok: false, why: s.error }; file = s; kind = s.mime === 'application/pdf' ? 'document' : 'image'; }
  const body = { provider: 'web', visitor: m.visitor, name: m.name || null, lang: m.lang, text, kind, message_id: m.id, ...(file ? { file_id: file.id, file_name: file.name, mime: file.mime } : {}) };
  if (await toAgent(token, body)) return { ok: true, by: v.agent_on ? 'agent' : 'team' };
  const r = await asSystem(async (d) => {
    const x = await d.val<{ route: string; conversation_id?: string; message_id?: number }>('select travel.intake($1)', [JSON.stringify({ provider: 'web', token, thread_key: m.visitor, reply_to: m.visitor, identities: [{ kind: 'web', value: m.visitor }], name: m.name, lang: m.lang, text: text || (kind === 'document' ? '[file]' : '[photo]'), kind, external_id: m.id })]);
    // nobody is going to answer by itself: the chat goes to the team, and the page says so
    if (x.route === 'agent' && x.conversation_id) { await d.q(`update travel.conversations set attention = coalesce(attention, 'handoff'), mode = 'human', human_since = now() where id = $1`, [x.conversation_id]); await d.q('select travel.notify_team($1, $2, $3, $4)', [v.agency_id, 'message', `${m.name || 'Website chat'}: ${text.slice(0, 120) || kind}`, `/inbox/${x.conversation_id}`]); }
    return x; });
  if (file && r.conversation_id && r.message_id) await understand(v.agency_id, r.conversation_id, v.channel, [{ external_id: m.id, message_id: r.message_id, caption: text, kind: kind as 'image', media_id: file.id, file_name: file.name, mime: file.mime }]);
  return { ok: true, by: 'team' };
}
