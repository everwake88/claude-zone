import 'server-only';
import { asSystem } from './db';

// Every model call the dashboard makes goes through here: one brain (GPT-6 Luna) for text and pictures, one for
// voice notes. The answer always follows a strict JSON schema, nothing is kept at the provider, and what it cost
// is written to the agency's own usage log.
const BASE = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
export const MODEL = process.env.AI_MODEL || 'gpt-6-luna';
export const VOICE_MODEL = process.env.TRANSCRIBE_MODEL || 'gpt-transcribe';
export const aiOn = () => !!process.env.OPENAI_API_KEY;
export class AiError extends Error { constructor(m: string, public kind: 'off' | 'budget' | 'failed' = 'failed') { super(m); } }

export type Schema = Record<string, unknown>;
const nullable = (s: Schema): Schema => ({ anyOf: [s, { type: 'null' }] });
/** small helpers to write strict schemas: every property is required, "not known" is null */
export const S = {
  str: (d?: string): Schema => ({ type: 'string', ...(d ? { description: d } : {}) }),
  strN: (d?: string): Schema => ({ type: ['string', 'null'], ...(d ? { description: d } : {}) }),
  num: (d?: string): Schema => ({ type: ['number', 'null'], ...(d ? { description: d } : {}) }),
  int: (d?: string): Schema => ({ type: ['integer', 'null'], ...(d ? { description: d } : {}) }),
  bool: (d?: string): Schema => ({ type: 'boolean', ...(d ? { description: d } : {}) }),
  en: (v: readonly string[], d?: string): Schema => ({ type: 'string', enum: [...v], ...(d ? { description: d } : {}) }),
  enN: (v: readonly string[], d?: string): Schema => ({ type: ['string', 'null'], enum: [...v, null], ...(d ? { description: d } : {}) }),
  arr: (i: Schema, d?: string): Schema => ({ type: 'array', items: i, ...(d ? { description: d } : {}) }),
  obj: (p: Record<string, Schema>, d?: string): Schema => ({ type: 'object', additionalProperties: false, required: Object.keys(p), properties: p, ...(d ? { description: d } : {}) }),
  orNull: nullable
};
export type Part = { type: 'text'; text: string } | { type: 'image'; mime: string; data: Buffer } | { type: 'file'; mime: string; name: string; data: Buffer };
type Usage = { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number }; output_tokens_details?: { reasoning_tokens?: number } };
export type OutItem = { type: string; name?: string; arguments?: string; call_id?: string; content?: { type: string; text?: string; refusal?: string }[]; [k: string]: unknown };

async function log(agency: string, conv: string | null, call: Record<string, unknown>) {
  await asSystem((d) => d.q('select travel.record_ai_usage($1, $2, $3)', [agency, conv, JSON.stringify([call])])).catch((e) => console.error('usage not recorded', e));
}
// the month's ceiling the agency set for AI: past it, the buttons say so instead of spending more
async function within(agency: string) {
  const r = await asSystem((d) => d.one<{ cap: number | null; used: number }>(`select ai_budget_usd as cap, (select coalesce(sum(cost_usd), 0) from travel.ai_usage u where u.agency_id = g.id and u.at >= date_trunc('month', now())) as used from travel.agencies g where id = $1`, [agency]));
  if (r?.cap && r.used >= r.cap) throw new AiError('monthly AI budget reached', 'budget');
}
export type Ask = { agency: string; step: string; instructions: string; input: Part[] | unknown[]; schema?: { name: string; schema: Schema }; tools?: Schema[]; effort?: 'none' | 'low' | 'medium' | 'high'; conv?: string | null; max?: number; timeout?: number; raw?: boolean };

/** the raw call: used by the copilot, which loops over tools */
export async function respond(a: Ask): Promise<{ output: OutItem[]; text: string }> {
  if (!aiOn()) throw new AiError('OPENAI_API_KEY is not set', 'off');
  await within(a.agency);
  const input = a.raw ? a.input : [{ role: 'user', content: (a.input as Part[]).map((p) => (p.type === 'text' ? { type: 'input_text', text: p.text } : p.type === 'image'
    ? { type: 'input_image', image_url: `data:${p.mime};base64,${p.data.toString('base64')}`, detail: 'high' } : { type: 'input_file', filename: p.name, file_data: `data:${p.mime};base64,${p.data.toString('base64')}` })) }];
  const body = { model: MODEL, instructions: a.instructions, input, reasoning: { effort: a.effort ?? 'low' }, max_output_tokens: a.max ?? 6000, store: false, include: ['reasoning.encrypted_content'], prompt_cache_key: `everwake-travel-${a.step}-${a.agency.slice(0, 8)}`,
    ...(a.tools ? { tools: a.tools, parallel_tool_calls: true } : {}), ...(a.schema ? { text: { format: { type: 'json_schema', name: a.schema.name, strict: true, schema: a.schema.schema } } } : {}) };
  const t0 = Date.now(); let status = 0; let err: string | undefined;
  for (let turn = 0; turn < 2; turn++) {
    try {
      const r = await fetch(`${BASE}/responses`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(a.timeout ?? 55_000) });
      status = r.status; const j = (await r.json().catch(() => null)) as { output?: OutItem[]; usage?: Usage; status?: string; error?: { message?: string } } | null;
      if (r.ok && j?.output) {
        const u = j.usage ?? {}; const text = j.output.filter((o) => o.type === 'message').flatMap((o) => o.content ?? []).map((c) => c.text ?? '').join('');
        await log(a.agency, a.conv ?? null, { step: a.step, model: MODEL, status, ms: Date.now() - t0, input: u.input_tokens, output: u.output_tokens, cached: u.input_tokens_details?.cached_tokens, written: u.input_tokens_details?.cache_write_tokens, thinking: u.output_tokens_details?.reasoning_tokens });
        if (j.status === 'incomplete') throw new AiError('the answer was cut short');
        return { output: j.output, text };
      }
      err = j?.error?.message ?? `HTTP ${status}`;
      if (status !== 429 && status < 500) break;
    } catch (e) { if (e instanceof AiError) throw e; err = e instanceof Error ? e.message : String(e); if (/timeout/i.test(err)) break; }
    if (turn === 0) await new Promise((r) => setTimeout(r, 1200));
  }
  await log(a.agency, a.conv ?? null, { step: a.step, model: MODEL, status, ms: Date.now() - t0, error: err });
  throw new AiError(err ?? 'no answer');
}
/** ask for one JSON answer */
export async function ask<R>(a: Ask & { schema: { name: string; schema: Schema } }): Promise<R> {
  const { text } = await respond(a);
  try { return JSON.parse(text) as R; } catch { throw new AiError('the answer was not readable'); }
}
export async function transcribe(agency: string, conv: string | null, data: Buffer, mime: string, seconds?: number): Promise<string> {
  if (!aiOn()) throw new AiError('OPENAI_API_KEY is not set', 'off');
  await within(agency);
  const ext = /ogg|opus/.test(mime) ? 'ogg' : /mp4|m4a|aac/.test(mime) ? 'm4a' : /mpeg|mp3/.test(mime) ? 'mp3' : /webm/.test(mime) ? 'webm' : /wav/.test(mime) ? 'wav' : 'ogg';
  const fd = new FormData(); fd.set('model', VOICE_MODEL); fd.set('file', new File([new Uint8Array(data)], `note.${ext}`, { type: mime || 'audio/ogg' }));
  fd.set('prompt', 'A customer writes to a travel agency by voice note, usually in Egyptian Arabic mixed with English travel words: hotels, cities, dates, prices, visa, Umrah. Write it as spoken.');
  const t0 = Date.now(); let status = 0;
  try {
    const r = await fetch(`${BASE}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: fd, signal: AbortSignal.timeout(50_000) });
    status = r.status; const j = (await r.json().catch(() => null)) as { text?: string; error?: { message?: string }; duration?: number } | null;
    if (!r.ok || typeof j?.text !== 'string') throw new Error(j?.error?.message ?? `HTTP ${status}`);
    await log(agency, conv, { step: 'voice', model: VOICE_MODEL, status, ms: Date.now() - t0, seconds: j.duration ?? seconds ?? null });
    return j.text.trim();
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e); await log(agency, conv, { step: 'voice', model: VOICE_MODEL, status, ms: Date.now() - t0, error: m }); throw new AiError(m);
  }
}
/** what to tell the person when an AI button could not do its job */
export function aiWords(e: unknown, t: (en: string, ar: string) => string): string {
  if (e instanceof AiError && e.kind === 'off') return t('AI is not connected on this server yet. Everwake adds the key once; everything else works without it.', 'الذكاء الاصطناعي غير موصول بهذا الخادم بعد. تضيف Everwake المفتاح مرة واحدة، وكل شيء آخر يعمل بدونه.');
  if (e instanceof AiError && e.kind === 'budget') return t('This month’s AI budget is used up. Raise it on the AI agent page.', 'انتهت ميزانية الذكاء الاصطناعي لهذا الشهر. يمكن زيادتها من صفحة المساعد الذكي.');
  return t('The AI could not finish this. Try again in a moment, or do it by hand.', 'لم يكتمل الأمر. حاول بعد لحظة أو نفّذه يدوياً.');
}
