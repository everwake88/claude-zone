// The hand-off note for a chat the desk itself handed to the team (the AI
// reply limit, Developer → AI & QA). The colleague who takes the chat reads
// what the case is, never why it reached them.
//
//   noteFromChat  a plain note written at once from the chat itself: what the
//                 customer asked last, and before that.
//   createHandoverNotes  one short AI call (the QA model, low thinking) that
//                 sums the chat up in a few labelled Arabic lines and picks the
//                 category. The desk swaps it in a few seconds later; without
//                 an OpenAI key, or if the call fails, the plain note stays.

const MAX_CHAT_CHARS = 16_000;
export const CATEGORIES = ['sales', 'complaint', 'followup', 'inquiry'];

// The agents' hidden markers (a quoted message, a photo, a reaction) as words.
export function plainText(v) {
  return String(v ?? '')
    .replace(/\[\[2BQUOTE:[^\]]*\]\]/g, '')
    .replace(/\[\[2BMEDIA:image:[^\]]*\]\]/g, '[صورة]')
    .replace(/\[\[2BMEDIA:audio:[^\]]*\]\]/g, '[رسالة صوتية]')
    .replace(/\[\[2BMEDIA:[a-z]+:[^\]]*\]\]/g, '[ملف]')
    .replace(/\[\[2BREACT:([^\]]*)\]\]/g, '[تفاعل $1]')
    .replace(/\[\[[^\]]*\]\]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

const clip = (s, n) => {
  const t = plainText(s).replace(/\s+/g, ' ');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// history: [{ sender: 'customer' | 'ai', body }] in order.
export function noteFromChat(history) {
  const asked = history.filter((h) => h.sender === 'customer').map((h) => clip(h.body, 140)).filter(Boolean);
  const last = asked.at(-1);
  if (!last) return null;
  const lines = [`آخر طلب من العميل: «${last}»`];
  const before = asked.slice(-4, -1).reverse();
  if (before.length) lines.push(`قبلها: ${before.map((t) => `«${t}»`).join(' · ')}`);
  const said = history.filter((h) => h.sender === 'ai').map((h) => clip(h.body, 160)).filter(Boolean).at(-1);
  if (said) lines.push(`آخر رد من المساعد: «${said}»`);
  return lines.join('\n');
}

export function instructionsFor(brand) {
  return [
    `You write the hand-off note for a customer-service colleague at ${brand}, an electronics and home-appliances retailer in Egypt.`,
    'The colleague is taking over a chat (WhatsApp, Messenger or Instagram) that the AI assistant was handling. They read your note first and must understand the case in ten seconds, without scrolling the chat.',
    '',
    'note: 2 to 6 short lines in Egyptian Arabic. Each line starts with one of these labels; leave out a line that has nothing to say:',
    '  الطلب: what the customer wants now, in one line.',
    '  المنتج: the product(s) they are interested in, with the model and the price they were told.',
    '  التفاصيل: budget, way to pay, city or address, order number, quantity, dates: only what they said.',
    '  اللي اتعمل: what the assistant already did (options offered, prices told, photos or links sent, questions answered).',
    '  الحالة: their mood or urgency, only when it matters (angry, in a hurry, hesitant).',
    '  المطلوب: the next step for the colleague (confirm the order, call them, check the order status, answer X).',
    '',
    'Rules:',
    '- Call the customer by the name they wrote in the chat. If they never wrote their name, write العميل. Never write حضرتك (it is only a polite form of address, not a name).',
    '- Only facts from the chat. Do not invent products, prices, numbers or promises.',
    '- Do not say why the chat reached the team, how many messages there were, or anything about limits, automation, the AI or the assistant\'s settings.',
    '- category: sales (they want to buy, or are close to buying, a product), complaint (a problem with an order or a product they have), followup (an existing order: status, delivery, return, exchange, warranty, installation), inquiry (anything else).',
  ].join('\n');
}

export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['category', 'note'],
  properties: {
    category: { type: 'string', enum: CATEGORIES },
    note: { type: 'string' },
  },
};

export function chatForNote(history) {
  const lines = history
    .map((h) => {
      const text = plainText(h.body);
      return text ? `${h.sender === 'customer' ? 'Customer' : 'Assistant'}: ${text}` : null;
    })
    .filter(Boolean);
  let body = lines.join('\n');
  if (body.length > MAX_CHAT_CHARS) body = `[… start left out]\n${body.slice(-MAX_CHAT_CHARS)}`;
  return `<chat>\n${body}\n</chat>`;
}

// Never the word حضرتك in place of the customer's name; nothing about limits.
export function cleanNote(note) {
  let t = String(note ?? '').replace(/\r/g, '').trim();
  t = t.replace(/حضرتك/g, 'العميل');
  t = t
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/(reply limit|limit of|حد (الردود|الرسايل|الرسائل)|عدد (الردود|الرسايل|الرسائل))/i.test(l))
    .join('\n');
  return t.slice(0, 1500) || null;
}

function outputJson(body) {
  let text = typeof body.output_text === 'string' ? body.output_text : '';
  if (!text && Array.isArray(body.output)) {
    for (const item of body.output) {
      if (item?.type !== 'message' || !Array.isArray(item.content)) continue;
      for (const c of item.content) if (c?.type === 'output_text' && c.text) text = c.text;
    }
  }
  return JSON.parse(text);
}

export function createHandoverNotes({ settings, config, log = console, fetchImpl = globalThis.fetch }) {
  const key = () => config.openaiApiKey || '';
  const base = () => String(config.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const brand = () => config.brandName || 'Kaza';

  // history: [{ sender, body }]. Returns { note, category } or null.
  async function write(history) {
    if (!key() || !fetchImpl) return null;
    const s = await settings.get();
    const request = {
      model: s.qa?.model || 'gpt-6-luna',
      instructions: instructionsFor(brand()),
      input: [{ role: 'user', content: [{ type: 'input_text', text: chatForNote(history) }] }],
      reasoning: { effort: 'low' },
      text: { format: { type: 'json_schema', name: 'handoff_note', strict: true, schema: SCHEMA } },
      max_output_tokens: 3000,
      store: false,
      prompt_cache_key: 'desk-handoff-note',
      prompt_cache_options: { mode: 'implicit', ttl: '30m' },
    };
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 60_000);
    try {
      const res = await fetchImpl(`${base()}/responses`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key()}` },
        body: JSON.stringify(request),
        signal: ctrl.signal,
      });
      const raw = await res.text();
      const body = raw ? JSON.parse(raw) : {};
      if (!res.ok || body.error) throw new Error(body.error?.message || `OpenAI answered HTTP ${res.status}`);
      const answer = outputJson(body);
      const note = cleanNote(answer.note);
      if (!note) return null;
      return { note, category: CATEGORIES.includes(answer.category) ? answer.category : 'inquiry' };
    } catch (err) {
      log.warn?.(`[handoff note] ${err.name === 'AbortError' ? 'OpenAI did not answer in time.' : String(err.message || err).slice(0, 300)}`);
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  return { write };
}
