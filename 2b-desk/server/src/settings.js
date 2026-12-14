// The routing / SLA numbers, read from desk.settings and cached briefly.
// Supervisors change them from the Settings page; the engine picks the new
// values up within a few seconds without a restart.
import { badRequest } from './errors.js';

export const DEFAULTS = {
  max_chats: 25,
  sla_minutes: 15,
  first_hold_minutes: 10,
  hop_minutes: 1,
  reminder_minutes: [5, 8],
  transfer_timeout_seconds: 60,
  offline_after_seconds: 90,
  auto_checkout_minutes: 30,
  timezone: 'Africa/Cairo',
  busy_replies_per_minute: 0.5,
  busy_typing_share: 0.25,
  idle_typing_share: 0.05,
  // Agents may whisper to each other (a supervisor switches this off and on).
  // Whispers to and from supervisors always work.
  agent_whispers: true,
  // Developer only (not sent to the team's dashboards): when the AI hands a
  // customer to the team by itself. See handoverDefaults below.
  ai_handover: null,
  // Developer only: AI scoring of the team's resolved chats against the QA card.
  qa: null,
};

// After this many AI replies the desk opens the chat for the team itself, so
// one long conversation cannot keep the AI (and its cost) going forever.
export const HANDOVER_DEFAULTS = {
  reply_limit: 10, // 0 = no limit
  // Nobody Ready when the limit is reached:
  //   handover = open the chat anyway; it waits in the queue for the next shift
  //   keep_ai  = the AI keeps answering until somebody is Ready, then hands over
  when_nobody_ready: 'handover',
  // A conversation's AI replies are counted over this many hours, and only
  // since the last time a human resolved a chat with the customer.
  window_hours: 24,
  note_ready: 'تمام يا فندم 🙏 هحوّل حضرتك دلوقتي لزميل من فريق خدمة العملاء يكمّل مع حضرتك.',
  note_waiting: 'تمام يا فندم 🙏 حوّلت محادثة حضرتك لفريق خدمة العملاء، وهيرد على حضرتك في أقرب وقت خلال مواعيد العمل.',
};

// The QA card, as in the quality team's sheet: 13 yes/no points, weights add up to 100.
// "guide" tells the scorer what earns the point.
export const QA_CRITERIA = [
  { key: 'greeting', section: 'Chat Handling', label: 'Greeting used properly', weight: 5,
    guide: 'Greets the customer politely when they take the chat (e.g. أهلاً بحضرتك / مساء الخير) and introduces themselves with the brand.' },
  { key: 'tone', section: 'Chat Handling', label: 'Used professional and friendly tone', weight: 5,
    guide: 'Polite and friendly all through (حضرتك, يا فندم); never rude, cold, sarcastic or blaming the customer.' },
  { key: 'grammar', section: 'Chat Handling', label: 'Grammar/spelling accuracy', weight: 5,
    guide: 'No careless spelling or grammar mistakes. Egyptian colloquial Arabic is fine; mistakes that change the meaning fail.' },
  { key: 'structure', section: 'Chat Handling', label: 'Structured & clear message flow', weight: 5,
    guide: 'Clear, organized messages in a sensible order; easy to read; no walls of text, no confusing or contradictory replies.' },
  { key: 'closing', section: 'Chat Handling', label: 'Closing with confirmation', weight: 5,
    guide: 'Before the chat ends: confirms the customer has what they need (anything else? / the order or next step) and says a polite goodbye. If the customer went quiet, a polite follow-up or closing line counts.' },
  { key: 'procedures', section: 'Process Adherence', label: 'Followed internal procedures correctly', weight: 5,
    guide: 'Follows the company procedures in the reference (payment, shipping fees, returns and refunds, warranty, order follow-up, cancellation, escalation). Pass when the reference does not cover the case and nothing is clearly wrong.' },
  { key: 'product_info', section: 'Process Adherence', label: 'Accurate product information provided', weight: 10,
    guide: 'Prices, specs, stock and offers the agent gave agree with the facts in the chat (what the AI quoted from the catalog, links, earlier answers) and with each other. Fail on wrong, contradictory or guessed details. Not applicable when no product information was given.' },
  { key: 'escalation', section: 'Process Adherence', label: 'Escalated only when necessary', weight: 5,
    guide: 'Solves what they can themselves; transfers or escalates (to a colleague, supervisor or another team) only when the case needs it, and does escalate when it does.' },
  { key: 'suggested', section: 'Sales Performance', label: 'Suggested relevant products', weight: 5,
    guide: 'Recommends products that fit what the customer asked for (budget, use, size, brand). Not applicable for complaints and after-sales chats where suggesting products would not fit.' },
  { key: 'upsell', section: 'Sales Performance', label: 'Used upselling/cross-selling techniques', weight: 20,
    guide: 'Offers a relevant upgrade or add-on at a good moment (a better model, accessory, bundle, extended warranty, installation) without being pushy. Not applicable for complaints and after-sales chats.' },
  { key: 'close_sale', section: 'Sales Performance', label: 'Closed the sale or pushed next step', weight: 10,
    guide: 'Moves the customer to a purchase or a clear next step: order placed, product link or payment / instalment steps sent, branch visit or call-back agreed. Not applicable for chats with nothing to sell.' },
  { key: 'empathy', section: 'Customer Experience', label: 'Maintained empathy and patience', weight: 10,
    guide: 'Shows understanding and patience, especially with complaints, delays or repeated questions; acknowledges how the customer feels.' },
  { key: 'resolved', section: 'Customer Experience', label: 'Resolved customer inquiry fully', weight: 10,
    guide: 'Every question or problem the customer raised was answered or solved, or handed to the right team with a clear promise; nothing left hanging.' },
];

export const QA_DEFAULTS = {
  enabled: true, // nothing runs until OPENAI_API_KEY is set on the desk
  per_agent_per_day: 10,
  model: 'gpt-6-luna',
  effort: 'low', // none | low | medium
  criteria: QA_CRITERIA,
  // The company's own rules for the scorer (internal procedures). Pasted by the
  // developer; never sent to customers.
  reference: '',
};

// What may be edited, and the allowed range for each value.
const RULES = {
  max_chats: { min: 1, max: 200, int: true },
  sla_minutes: { min: 1, max: 240 },
  first_hold_minutes: { min: 0.5, max: 240 },
  hop_minutes: { min: 0.25, max: 60 },
  transfer_timeout_seconds: { min: 10, max: 600, int: true },
  offline_after_seconds: { min: 30, max: 900, int: true },
  auto_checkout_minutes: { min: 5, max: 600, int: true },
  busy_replies_per_minute: { min: 0, max: 20 },
  busy_typing_share: { min: 0, max: 1 },
  idle_typing_share: { min: 0, max: 1 },
};

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max);

export function cleanHandover(raw, current = HANDOVER_DEFAULTS) {
  if (!isObj(raw)) throw badRequest('Send the hand-over settings as an object.');
  const out = { ...current };
  if (raw.reply_limit !== undefined) {
    const n = Number(raw.reply_limit);
    if (!Number.isInteger(n) || n < 0 || n > 200) throw badRequest('The reply limit must be a whole number from 0 (no limit) to 200.');
    out.reply_limit = n;
  }
  if (raw.when_nobody_ready !== undefined) {
    if (!['handover', 'keep_ai'].includes(raw.when_nobody_ready)) throw badRequest('Choose "handover" or "keep_ai" for when nobody is Ready.');
    out.when_nobody_ready = raw.when_nobody_ready;
  }
  if (raw.window_hours !== undefined) {
    const n = Number(raw.window_hours);
    if (!Number.isFinite(n) || n < 1 || n > 720) throw badRequest('Count replies over 1 to 720 hours.');
    out.window_hours = n;
  }
  for (const k of ['note_ready', 'note_waiting']) {
    if (raw[k] === undefined) continue;
    const t = text(raw[k], 1000);
    if (!t) throw badRequest('The message to the customer cannot be empty.');
    out[k] = t;
  }
  return out;
}

const KEY_RE = /^[a-z][a-z0-9_]{1,39}$/;

export function cleanQa(raw, current = QA_DEFAULTS) {
  if (!isObj(raw)) throw badRequest('Send the QA settings as an object.');
  const out = { ...current };
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') throw badRequest('QA scoring must be on (true) or off (false).');
    out.enabled = raw.enabled;
  }
  if (raw.per_agent_per_day !== undefined) {
    const n = Number(raw.per_agent_per_day);
    if (!Number.isInteger(n) || n < 0 || n > 200) throw badRequest('Chats per agent per day must be a whole number from 0 to 200.');
    out.per_agent_per_day = n;
  }
  if (raw.effort !== undefined) {
    if (!['none', 'low', 'medium'].includes(raw.effort)) throw badRequest('Thinking must be none, low or medium.');
    out.effort = raw.effort;
  }
  if (raw.model !== undefined) {
    const m = String(raw.model).trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._:-]{0,79}$/.test(m)) throw badRequest('That is not a model name.');
    out.model = m;
  }
  if (raw.reference !== undefined) out.reference = text(raw.reference, 40_000);
  if (raw.criteria !== undefined) {
    if (!Array.isArray(raw.criteria) || !raw.criteria.length || raw.criteria.length > 30) {
      throw badRequest('The QA card needs 1 to 30 points.');
    }
    const seen = new Set();
    out.criteria = raw.criteria.map((c, i) => {
      if (!isObj(c)) throw badRequest(`Point ${i + 1} is not valid.`);
      const label = text(c.label, 120);
      if (!label) throw badRequest(`Point ${i + 1} needs a name.`);
      let key = String(c.key || '').trim().toLowerCase();
      if (!KEY_RE.test(key)) key = `p${i + 1}`;
      while (seen.has(key)) key = `${key}_${i + 1}`;
      seen.add(key);
      const weight = Number(c.weight);
      if (!Number.isFinite(weight) || weight < 0 || weight > 100) throw badRequest(`"${label}": the weight must be between 0 and 100.`);
      return { key, section: text(c.section, 60) || 'Other', label, weight, guide: text(c.guide, 600) };
    });
    if (!out.criteria.some((c) => c.weight > 0)) throw badRequest('At least one point needs a weight above 0.');
  }
  return out;
}

function derive(s) {
  const min = 60_000;
  const reminders = (Array.isArray(s.reminder_minutes) ? s.reminder_minutes : [])
    .map(Number)
    .filter((m) => Number.isFinite(m) && m > 0)
    .sort((a, b) => a - b);
  return {
    ...s,
    ai_handover: { ...HANDOVER_DEFAULTS, ...(isObj(s.ai_handover) ? s.ai_handover : {}) },
    qa: { ...QA_DEFAULTS, ...(isObj(s.qa) ? s.qa : {}) },
    reminder_minutes: reminders,
    slaMs: s.sla_minutes * min,
    firstHoldMs: s.first_hold_minutes * min,
    hopMs: s.hop_minutes * min,
    reminderMs: reminders.map((m) => m * min),
    transferTimeoutMs: s.transfer_timeout_seconds * 1000,
    offlineAfterMs: s.offline_after_seconds * 1000,
    autoCheckoutMs: s.auto_checkout_minutes * min,
  };
}

export function createSettings(db) {
  let cache = null;
  let loadedAt = 0;

  async function get(runner = db, { fresh = false } = {}) {
    if (!fresh && cache && Date.now() - loadedAt < 3000) return cache;
    const rows = await runner.q('SELECT key, value FROM desk.settings');
    const s = { ...DEFAULTS };
    for (const r of rows) if (r.key in DEFAULTS) s[r.key] = r.value;
    cache = derive(s);
    loadedAt = Date.now();
    return cache;
  }

  async function update(patch) {
    const clean = {};
    for (const [key, raw] of Object.entries(patch || {})) {
      if (key === 'reminder_minutes') {
        const list = (Array.isArray(raw) ? raw : String(raw).split(','))
          .map((v) => Number(v))
          .filter((v) => Number.isFinite(v));
        if (list.length > 6 || list.some((v) => v <= 0 || v > 240)) {
          throw badRequest('Reminders must be up to 6 values between 0 and 240 minutes.');
        }
        clean[key] = [...new Set(list)].sort((a, b) => a - b);
      } else if (key === 'timezone') {
        const tz = String(raw);
        try {
          new Intl.DateTimeFormat('en', { timeZone: tz });
        } catch {
          throw badRequest(`"${tz}" is not a time zone. Use a name like Africa/Cairo.`);
        }
        clean[key] = tz;
      } else if (key === 'agent_whispers') {
        if (typeof raw !== 'boolean') throw badRequest('agent whispers must be on (true) or off (false).');
        clean[key] = raw;
      } else if (RULES[key]) {
        const n = Number(raw);
        const r = RULES[key];
        if (!Number.isFinite(n) || n < r.min || n > r.max || (r.int && !Number.isInteger(n))) {
          throw badRequest(`${key.replace(/_/g, ' ')} must be between ${r.min} and ${r.max}.`);
        }
        clean[key] = n;
      }
    }
    const merged = { ...(await get(db, { fresh: true })), ...clean };
    if (merged.first_hold_minutes > merged.sla_minutes) {
      throw badRequest('The first agent cannot hold a chat longer than the SLA itself.');
    }
    for (const [key, value] of Object.entries(clean)) {
      await db.q(
        `INSERT INTO desk.settings (key, value, updated_at) VALUES ($1, $2, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [key, JSON.stringify(value)],
      );
    }
    cache = null;
    return get(db, { fresh: true });
  }

  // Developer settings: saved whole, one key each.
  async function updateDev({ ai_handover, qa } = {}) {
    const cur = await get(db, { fresh: true });
    const sets = [];
    if (ai_handover !== undefined) sets.push(['ai_handover', cleanHandover(ai_handover, cur.ai_handover)]);
    if (qa !== undefined) sets.push(['qa', cleanQa(qa, cur.qa)]);
    for (const [key, value] of sets) {
      await db.q(
        `INSERT INTO desk.settings (key, value, updated_at) VALUES ($1, $2, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [key, JSON.stringify(value)],
      );
    }
    cache = null;
    return get(db, { fresh: true });
  }

  return { get, update, updateDev, invalidate: () => (cache = null) };
}

// The subset the dashboard needs to draw countdowns and rules.
export function publicSettings(s) {
  return {
    max_chats: s.max_chats,
    sla_minutes: s.sla_minutes,
    first_hold_minutes: s.first_hold_minutes,
    hop_minutes: s.hop_minutes,
    reminder_minutes: s.reminder_minutes,
    transfer_timeout_seconds: s.transfer_timeout_seconds,
    offline_after_seconds: s.offline_after_seconds,
    auto_checkout_minutes: s.auto_checkout_minutes,
    timezone: s.timezone,
    busy_replies_per_minute: s.busy_replies_per_minute,
    busy_typing_share: s.busy_typing_share,
    idle_typing_share: s.idle_typing_share,
    agent_whispers: s.agent_whispers !== false,
  };
}
