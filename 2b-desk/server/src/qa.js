// QA: quality scores for the team's resolved chats, against the QA card
// (Developer → AI & QA). Every minute:
//
//   1. pick   each chat resolved since the last look is scored with the chance
//             that gives each agent about N scored chats a day (N = "chats per
//             agent per day", their usual daily number of chats decides the
//             chance), so the sample spreads over the whole shift. Yesterday's
//             shortfall is filled up once after midnight.
//   2. score  one short AI call per chat (gpt-6-luna, JSON answer), with the
//             card and the company reference kept first so they are cached.
//
// The agent scored is the one who wrote most of the replies. A supervisor can
// correct any point, or ask for a chat to be scored that was not picked.
import { costOf, loadPricing } from './aicosts.js';
import { badRequest, conflict, forbidden, notFound } from './errors.js';
import { isSupervisor } from './desk.js';

const MAX_ATTEMPTS = 3;
const SETTLE_MS = 2 * 60_000; // a chat is picked 2 minutes after it was resolved
const MAX_CHAT_CHARS = 24_000;

const CHANNEL_NAME = { whatsapp: 'WhatsApp', messenger: 'Messenger', instagram: 'Instagram' };

// --------------------------------------------------------------- scoring maths

export function scoreOf(items) {
  let earned = 0;
  let applicable = 0;
  for (const it of items) {
    const w = Number(it.weight) || 0;
    if (it.pass === null || it.pass === undefined) continue;
    applicable += w;
    if (it.pass === true) earned += w;
  }
  return applicable > 0 ? Math.round((earned / applicable) * 10000) / 100 : null;
}

// ---------------------------------------------------------------- the prompt

export function instructionsFor(qa, brand) {
  const card = qa.criteria
    .map((c, i) => `${i + 1}. [${c.key}] ${c.label} — ${c.section}, weight ${c.weight}\n   Earns the point: ${c.guide || c.label}`)
    .join('\n');
  const reference = String(qa.reference || '').trim();
  return [
    `You review the quality of ${brand}'s customer service chats. You score ONE chat that a human agent handled, against the QA card below.`,
    '',
    'Rules:',
    '- Score only the agent marked as the scored agent. Messages from the AI assistant (before the team took over) and from other team members are context only.',
    '- Customers write in Egyptian Arabic, English or both; Egyptian colloquial Arabic is normal and correct.',
    '- For each point: pass = true when the agent did it, false when they should have and did not (or did it wrong), null only when the point truly does not apply to this chat (as its guide says).',
    '- Be fair: do not fail a point the chat gave no chance to do, and do not invent facts. A short chat about one question can pass most points.',
    '- reason: one short English sentence with the evidence (quote a few words when useful).',
    '- summary: one or two English sentences for the supervisor: the main strength and the main thing to improve.',
    '',
    'QA card:',
    card,
    '',
    reference ? `Company reference (procedures and facts the agent must follow):\n<reference>\n${reference}\n</reference>` : 'Company reference: none given. Judge procedures by common sense for an electronics retailer.',
  ].join('\n');
}

export function schemaFor(qa) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['points', 'summary'],
    properties: {
      points: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['key', 'pass', 'reason'],
          properties: {
            key: { type: 'string', enum: qa.criteria.map((c) => c.key) },
            pass: { type: ['boolean', 'null'] },
            reason: { type: 'string' },
          },
        },
      },
      summary: { type: 'string' },
    },
  };
}

const hhmm = (d, tz) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d));

function minutes(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const m = Math.round(ms / 60_000);
  return m < 1 ? 'under a minute' : m === 1 ? '1 minute' : `${m} minutes`;
}

// The chat as the scorer reads it: a few facts, then every message with its time.
export function chatText({ conv, messages, events, scored, names, tz }) {
  const first = (id) => String(names.get(id) || 'Agent').split(' ')[0];
  const opened = events.find((e) => e.type === 'opened');
  const by = opened?.data?.by === 'ai_limit' ? 'the AI, automatically after its reply limit' : opened ? 'the AI assistant' : 'the team';
  const scoredFirst = messages.find((m) => m.sender === 'agent' && m.user_id === scored);
  const firstWait = scoredFirst
    ? (() => {
        const before = messages.filter((m) => m.sender === 'customer' && new Date(m.created_at) <= new Date(scoredFirst.created_at));
        const lastQ = before.at(-1);
        return lastQ ? new Date(scoredFirst.created_at) - new Date(lastQ.created_at) : null;
      })()
    : null;
  const others = [...new Set(messages.filter((m) => m.sender === 'agent' && m.user_id !== scored).map((m) => names.get(m.user_id)))].filter(Boolean);
  const facts = [
    `Channel: ${CHANNEL_NAME[conv.channel] || conv.channel}. Category: ${conv.category}.`,
    `Handed to the team by ${by}${conv.summary && opened?.data?.by !== 'ai_limit' ? `; the AI's note: "${String(conv.summary).slice(0, 400)}"` : ''}.`,
    `Scored agent: ${names.get(scored) || 'Agent'} (their messages are marked ★). Their first reply came ${minutes(firstWait)} after the customer wrote.`,
    others.length ? `Other team members in this chat: ${others.join(', ')}.` : null,
    conv.transfers ? `The chat changed hands ${conv.transfers} time(s).` : null,
    conv.late_cycles ? `The customer waited longer than the reply time limit ${conv.late_cycles} time(s).` : null,
    `Resolved at ${hhmm(conv.closed_at, tz)} by ${names.get(conv.closed_by) || 'the team'}${conv.close_note ? `, note: "${String(conv.close_note).slice(0, 300)}"` : ''}.`,
  ].filter(Boolean);

  const lines = messages.map((m) => {
    const who = m.sender === 'customer' ? 'Customer'
      : m.sender === 'ai' ? 'AI assistant'
        : m.user_id === scored ? `★ ${first(m.user_id)}` : `${first(m.user_id)} (colleague)`;
    const failed = m.delivery === 'failed' ? ' [not delivered]' : '';
    return `[${hhmm(m.created_at, tz)}] ${who}: ${String(m.body).replace(/\s+\n/g, '\n').trim()}${failed}`;
  });
  // Very long chats: the AI's part is cut first, from the start.
  let body = lines.join('\n');
  if (body.length > MAX_CHAT_CHARS) {
    const firstTeam = messages.findIndex((m) => m.sender === 'agent');
    const keep = lines.slice(Math.max(0, firstTeam - 6));
    body = `[… ${Math.max(0, firstTeam - 6)} earlier messages left out]\n${keep.join('\n')}`;
    if (body.length > MAX_CHAT_CHARS) body = `[… start left out]\n${body.slice(-MAX_CHAT_CHARS)}`;
  }
  return `<facts>\n${facts.join('\n')}\n</facts>\n<chat>\n${body}\n</chat>`;
}

function outputJson(body) {
  let text = typeof body.output_text === 'string' ? body.output_text : '';
  if (!text && Array.isArray(body.output)) {
    for (const item of body.output) {
      if (item?.type !== 'message' || !Array.isArray(item.content)) continue;
      for (const c of item.content) if (c?.type === 'output_text' && c.text) text = c.text;
    }
  }
  if (!text) throw new Error('The scorer gave no answer.');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('The scorer did not answer in JSON.');
  }
}

function usageOf(body) {
  const u = body.usage || {};
  const n = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0);
  return {
    input: n(u.input_tokens),
    cached: n(u.input_tokens_details?.cached_tokens),
    cache_write: n(u.input_tokens_details?.cache_write_tokens),
    output: n(u.output_tokens),
    reasoning: n(u.output_tokens_details?.reasoning_tokens),
  };
}

// --------------------------------------------------------------------- module

export function createQa({ db, settings, clock, config, log = console, fetchImpl = globalThis.fetch, random = Math.random }) {
  const key = () => config.openaiApiKey || '';
  const base = () => String(config.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const brand = () => config.brandName || 'Kaza';
  let timer = null;
  let busy = false;
  let lastRun = Promise.resolve();
  const inFlight = new Set();

  const getMark = async (name) => (await db.one('SELECT value FROM desk.settings WHERE key = $1', [name]))?.value ?? null;
  const setMark = (name, value) =>
    db.q(
      `INSERT INTO desk.settings (key, value, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [name, JSON.stringify(value)],
    );

  // Who wrote most of the replies (ties: whoever resolved it, then the first to reply).
  async function scoredAgent(runner, conv) {
    const rows = await runner.q(
      `SELECT m.user_id, count(*)::int AS n, min(m.created_at) AS first_at
         FROM desk.messages m JOIN desk.users u ON u.id = m.user_id
        WHERE m.conversation_id = $1 AND m.sender = 'agent' AND m.delivery = 'sent' AND u.role <> 'developer'
        GROUP BY m.user_id`,
      [conv.id],
    );
    if (!rows.length) return null;
    rows.sort((a, b) => b.n - a.n || (b.user_id === conv.closed_by) - (a.user_id === conv.closed_by) || new Date(a.first_at) - new Date(b.first_at));
    return rows[0].user_id;
  }

  // How many chats an agent usually has a day (last 7 days before `start`).
  async function usualPerDay(userId, start, tz) {
    const row = await db.one(
      `SELECT count(DISTINCT m.conversation_id)::int AS chats,
              count(DISTINCT (c.closed_at AT TIME ZONE $4)::date)::int AS days
         FROM desk.messages m JOIN desk.conversations c ON c.id = m.conversation_id
        WHERE m.sender = 'agent' AND m.user_id = $1 AND m.delivery = 'sent'
          AND c.status = 'closed' AND c.closed_at >= $2 AND c.closed_at < $3`,
      [userId, new Date(start.getTime() - 7 * 86400_000), start, tz],
    );
    return row.days ? row.chats / row.days : 0;
  }

  const localDay = async (at, tz) => (await db.one(`SELECT to_char($1::timestamptz AT TIME ZONE $2, 'YYYY-MM-DD') AS d`, [at, tz])).d;
  const dayStart = async (at, tz) =>
    new Date((await db.one(`SELECT date_trunc('day', $1::timestamptz AT TIME ZONE $2) AT TIME ZONE $2 AS s`, [at, tz])).s);

  async function counted(userId, day) {
    return (await db.one(
      `SELECT count(*)::int AS n FROM desk.qa_reviews WHERE user_id = $1 AND day = $2 AND how <> 'asked'`,
      [userId, day],
    )).n;
  }

  async function addReview(conv, userId, day, how, at) {
    return db.one(
      `INSERT INTO desk.qa_reviews (conversation_id, user_id, day, how, picked_at)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (conversation_id) DO NOTHING RETURNING *`,
      [conv.id, userId, day, how, at],
    );
  }

  async function pick(at = clock.now()) {
    const s = await settings.get();
    const qa = s.qa;
    if (!qa.enabled || !key() || !qa.per_agent_per_day) return { picked: 0 };
    const tz = s.timezone;
    const mark = await getMark('qa_cursor');
    const until = new Date(at.getTime() - SETTLE_MS);
    const todayStart = await dayStart(at, tz);
    // Never back-fill earlier days (first start, or switched off for a while).
    const fresh = !mark?.at || new Date(mark.at) < todayStart;
    const from = fresh ? todayStart : new Date(mark.at);
    const fromId = fresh ? 0 : Number(mark.id) || 0;
    if (!mark?.at) await setMark('qa_topped_up', await localDay(new Date(todayStart.getTime() - 12 * 3600_000), tz));
    const rows = await db.q(
      `SELECT c.*, (c.closed_at AT TIME ZONE $3)::date::text AS day FROM desk.conversations c
        WHERE c.status = 'closed' AND c.first_reply_at IS NOT NULL
          AND (c.closed_at, c.id) > ($1::timestamptz, $4::bigint) AND c.closed_at <= $2
        ORDER BY c.closed_at, c.id LIMIT 2000`,
      [from, until, tz, fromId],
    );
    let picked = 0;
    const chance = new Map();
    for (const conv of rows) {
      const userId = await scoredAgent(db, conv);
      if (userId) {
        const done = await counted(userId, conv.day);
        if (done < qa.per_agent_per_day) {
          if (!chance.has(userId)) {
            const usual = await usualPerDay(userId, await dayStart(new Date(conv.closed_at), tz), tz);
            chance.set(userId, usual > 0 ? Math.min(1, qa.per_agent_per_day / usual) : 1);
          }
          if (random() < chance.get(userId) && (await addReview(conv, userId, conv.day, 'sample', at))) picked++;
        }
      }
    }
    if (rows.length) {
      const last = rows.at(-1);
      await setMark('qa_cursor', { at: new Date(last.closed_at).toISOString(), id: Number(last.id) });
    } else if (fresh) {
      await setMark('qa_cursor', { at: from.toISOString(), id: 0 });
    }
    picked += await topUp(at, qa, tz);
    return { picked };
  }

  // Once a day, after midnight: agents who got fewer than N scored chats
  // yesterday get the rest from yesterday's chats, at random.
  async function topUp(at, qa, tz) {
    const yesterday = await localDay(new Date((await dayStart(at, tz)).getTime() - 12 * 3600_000), tz);
    if ((await getMark('qa_topped_up')) === yesterday) return 0;
    const start = await dayStart(new Date((await dayStart(at, tz)).getTime() - 12 * 3600_000), tz);
    const end = await dayStart(at, tz);
    if (at.getTime() - end.getTime() < SETTLE_MS) return 0;
    const rows = await db.q(
      `SELECT c.* FROM desk.conversations c
        WHERE c.status = 'closed' AND c.first_reply_at IS NOT NULL AND c.closed_at >= $1 AND c.closed_at < $2
          AND NOT EXISTS (SELECT 1 FROM desk.qa_reviews r WHERE r.conversation_id = c.id)`,
      [start, end],
    );
    const byAgent = new Map();
    for (const conv of rows) {
      const userId = await scoredAgent(db, conv);
      if (!userId) continue;
      if (!byAgent.has(userId)) byAgent.set(userId, []);
      byAgent.get(userId).push(conv);
    }
    let picked = 0;
    for (const [userId, convs] of byAgent) {
      let need = qa.per_agent_per_day - (await counted(userId, yesterday));
      const pool = convs.slice();
      while (need > 0 && pool.length) {
        const conv = pool.splice(Math.floor(random() * pool.length), 1)[0];
        if (await addReview(conv, userId, yesterday, 'top_up', at)) {
          picked++;
          need--;
        }
      }
    }
    await setMark('qa_topped_up', yesterday);
    return picked;
  }

  async function scoreOne(review) {
    const s = await settings.get();
    const qa = s.qa;
    const at = clock.now();
    const conv = await db.one('SELECT * FROM desk.conversations WHERE id = $1', [review.conversation_id]);
    const [messages, events, users] = await Promise.all([
      db.q(
        `SELECT sender, user_id, body, delivery, created_at FROM desk.messages
          WHERE conversation_id = $1 ORDER BY created_at, id LIMIT 600`,
        [conv.id],
      ),
      db.q(`SELECT type, data FROM desk.events WHERE conversation_id = $1 ORDER BY id`, [conv.id]),
      db.q('SELECT id, full_name FROM desk.users'),
    ]);
    const names = new Map(users.map((u) => [u.id, u.full_name]));
    const request = {
      model: qa.model,
      instructions: instructionsFor(qa, brand()),
      input: [{ role: 'user', content: [{ type: 'input_text', text: chatText({ conv, messages, events, scored: review.user_id, names, tz: s.timezone }) }] }],
      reasoning: { effort: qa.effort },
      text: { format: { type: 'json_schema', name: 'qa_score', strict: true, schema: schemaFor(qa) } },
      max_output_tokens: 6000,
      store: false,
      prompt_cache_key: 'desk-qa',
      prompt_cache_options: { mode: 'implicit', ttl: '30m' },
    };
    let body;
    let status = 0;
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 90_000);
    try {
      const res = await fetchImpl(`${base()}/responses`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key()}` },
        body: JSON.stringify(request),
        signal: ctrl.signal,
      });
      status = res.status;
      const raw = await res.text();
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        body = { error: { message: raw.slice(0, 200) } };
      }
      if (!res.ok || body.error) throw new Error(body.error?.message || `OpenAI answered HTTP ${status}`);
      const answer = outputJson(body);
      const found = new Map((Array.isArray(answer.points) ? answer.points : []).map((p) => [p.key, p]));
      const items = qa.criteria.map((c) => {
        const p = found.get(c.key);
        return {
          key: c.key, section: c.section, label: c.label, weight: c.weight,
          pass: p && typeof p.pass === 'boolean' ? p.pass : null,
          reason: p ? String(p.reason || '').slice(0, 400) : 'The scorer did not answer this point.',
          by: 'ai',
        };
      });
      const u = usageOf(body);
      const { prices } = await loadPricing(db);
      const { usd } = costOf([{ model: body.model || qa.model, ...u }], prices);
      return db.one(
        `UPDATE desk.qa_reviews
            SET status = 'scored', score = $2, items = $3, summary = $4, model = $5,
                input_tokens = $6, cached_tokens = $7, output_tokens = $8, reasoning_tokens = $9,
                cost_usd = $10, attempts = attempts + 1, error = NULL, scored_at = $11
          WHERE id = $1 RETURNING *`,
        [review.id, scoreOf(items), JSON.stringify(items), String(answer.summary || '').slice(0, 1000),
          String(body.model || qa.model).toLowerCase(), u.input, u.cached, u.output, u.reasoning, usd, at],
      );
    } catch (err) {
      const message = err.name === 'AbortError' ? 'OpenAI did not answer in time.' : String(err.message || err).slice(0, 300);
      log.warn?.(`[qa] chat ${review.conversation_id}: ${message}`);
      // Paid for even when the answer was unusable.
      let usd = null;
      if (body?.usage) {
        const { prices } = await loadPricing(db);
        usd = costOf([{ model: body.model || qa.model, ...usageOf(body) }], prices).usd;
      }
      return db.one(
        `UPDATE desk.qa_reviews
            SET attempts = attempts + 1, error = $2,
                status = CASE WHEN attempts + 1 >= $3 THEN 'failed' ELSE 'pending' END,
                cost_usd = COALESCE(cost_usd, 0) + COALESCE($4::numeric, 0)
          WHERE id = $1 RETURNING *`,
        [review.id, message, MAX_ATTEMPTS, usd],
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  async function scorePending(limit = 6) {
    if (!key()) return 0;
    const due = (await db.q(
      `SELECT * FROM desk.qa_reviews WHERE status = 'pending' AND attempts < $1 ORDER BY (how = 'asked') DESC, picked_at LIMIT $2`,
      [MAX_ATTEMPTS, limit + inFlight.size],
    )).filter((r) => !inFlight.has(r.id)).slice(0, limit);
    for (const r of due) {
      inFlight.add(r.id);
      try {
        await scoreOne(r);
      } finally {
        inFlight.delete(r.id);
      }
    }
    return due.length;
  }

  function tick() {
    if (busy) return lastRun;
    busy = true;
    lastRun = (async () => {
      try {
        await pick();
        await scorePending();
      } catch (err) {
        log.error?.('[qa]', err);
      } finally {
        busy = false;
      }
    })();
    return lastRun;
  }

  function start(ms = 60_000) {
    stop();
    timer = setInterval(tick, ms);
    timer.unref?.();
    setTimeout(tick, 5_000).unref?.();
  }
  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  // ---- for the dashboard ----------------------------------------------------

  const REVIEW_FIELDS = `r.id, r.conversation_id, r.user_id, u.full_name AS agent_name, r.day::text AS day, r.status, r.how,
    r.score::float AS score, r.items, r.summary, r.error, r.picked_at, r.scored_at, r.edited_at, e.full_name AS edited_by_name`;
  const REVIEW_FROM = `FROM desk.qa_reviews r JOIN desk.users u ON u.id = r.user_id LEFT JOIN desk.users e ON e.id = r.edited_by`;

  // A chat's review, for supervisors and for the agent it scores.
  async function forChat(auth, convId) {
    const r = await db.one(`SELECT ${REVIEW_FIELDS} ${REVIEW_FROM} WHERE r.conversation_id = $1`, [convId]);
    if (!r) return null;
    if (!isSupervisor(auth.user) && r.user_id !== auth.user.id) return null;
    return r;
  }

  // A supervisor wants this chat scored (or scored again after a failure).
  async function ask(auth, convId) {
    if (!isSupervisor(auth.user)) throw forbidden('Supervisors only.');
    if (!key()) throw conflict('QA scoring needs OPENAI_API_KEY on the desk server.');
    const conv = await db.one('SELECT * FROM desk.conversations WHERE id = $1', [convId]);
    if (!conv) throw notFound('This chat no longer exists.');
    if (conv.status !== 'closed') throw conflict('Resolve the chat first; QA scores resolved chats.');
    const userId = await scoredAgent(db, conv);
    if (!userId) throw conflict('Nobody from the team replied in this chat, so there is nothing to score.');
    const s = await settings.get();
    const day = await localDay(new Date(conv.closed_at), s.timezone);
    const existing = await db.one('SELECT * FROM desk.qa_reviews WHERE conversation_id = $1', [convId]);
    if (existing && existing.status !== 'failed') throw conflict('This chat already has a QA score.');
    if (existing) {
      await db.q(`UPDATE desk.qa_reviews SET status = 'pending', attempts = 0, error = NULL, picked_at = $2 WHERE id = $1`, [
        existing.id, clock.now(),
      ]);
    } else {
      await addReview(conv, userId, day, 'asked', clock.now());
    }
    lastRun = lastRun.then(() => scorePending()).catch((err) => log.error?.('[qa]', err));
    return forChat(auth, convId);
  }

  // A supervisor corrects points: { items: [{ key, pass: true|false|null }] }.
  async function adjust(auth, convId, body) {
    if (!isSupervisor(auth.user)) throw forbidden('Supervisors only.');
    const r = await db.one('SELECT * FROM desk.qa_reviews WHERE conversation_id = $1', [convId]);
    if (!r) throw notFound('This chat has no QA score.');
    if (r.status !== 'scored') throw conflict('Wait for the score first.');
    const changes = new Map((Array.isArray(body?.items) ? body.items : []).map((i) => [String(i.key), i]));
    if (!changes.size) throw badRequest('Nothing to change.');
    const items = r.items.map((it) => {
      const ch = changes.get(it.key);
      if (!ch) return it;
      if (![true, false, null].includes(ch.pass)) throw badRequest('Each point is passed (true), failed (false) or not applicable (null).');
      if (ch.pass === it.pass) return it;
      return { ...it, pass: ch.pass, by: 'human', ai_pass: it.by === 'ai' ? it.pass : it.ai_pass };
    });
    await db.q(
      `UPDATE desk.qa_reviews SET items = $2, score = $3, edited_by = $4, edited_at = $5 WHERE id = $1`,
      [r.id, JSON.stringify(items), scoreOf(items), auth.user.id, clock.now()],
    );
    return forChat(auth, convId);
  }

  // Per agent: the day's average and count, and the last 30 days.
  async function agentScores(date) {
    const rows = await db.q(
      `SELECT user_id,
              avg(score) FILTER (WHERE day = $1::date)::float AS day_avg,
              count(score) FILTER (WHERE day = $1::date)::int AS day_count,
              avg(score)::float AS month_avg,
              count(score)::int AS month_count
         FROM desk.qa_reviews
        WHERE status = 'scored' AND score IS NOT NULL AND day > $1::date - 30 AND day <= $1::date
        GROUP BY user_id`,
      [date],
    );
    return Object.fromEntries(rows.map((r) => [r.user_id, r]));
  }

  async function dayList(date) {
    return db.q(
      `SELECT ${REVIEW_FIELDS}, c.customer_name, c.channel, c.category, c.closed_at
         ${REVIEW_FROM} JOIN desk.conversations c ON c.id = r.conversation_id
        WHERE r.day = $1::date ORDER BY c.closed_at DESC LIMIT 500`,
      [date],
    );
  }

  async function mine(userId, at, tz) {
    const today = await localDay(at, tz);
    return (await agentScores(today))[userId] || { day_avg: null, day_count: 0, month_avg: null, month_count: 0 };
  }

  async function status(at = clock.now()) {
    const s = await settings.get();
    const today = await localDay(at, s.timezone);
    const row = await db.one(
      `SELECT count(*) FILTER (WHERE day = $1::date)::int AS today,
              count(*) FILTER (WHERE day = $1::date AND status = 'scored')::int AS scored_today,
              count(*) FILTER (WHERE status = 'pending')::int AS pending,
              count(*) FILTER (WHERE status = 'failed' AND day > $1::date - 7)::int AS failed_week,
              COALESCE(sum(cost_usd) FILTER (WHERE day = $1::date), 0)::float AS cost_today_usd,
              COALESCE(sum(cost_usd) FILTER (WHERE day > $1::date - 30), 0)::float AS cost_30d_usd,
              count(*) FILTER (WHERE day > $1::date - 30 AND status = 'scored')::int AS scored_30d,
              (SELECT error FROM desk.qa_reviews WHERE error IS NOT NULL ORDER BY id DESC LIMIT 1) AS last_error
         FROM desk.qa_reviews`,
      [today],
    );
    const { usd_egp_rate } = await loadPricing(db);
    return { key_set: !!key(), ...row, usd_egp_rate };
  }

  return {
    pick, topUp, scoreOne, scorePending, tick, start, stop, idle: () => lastRun,
    forChat, ask, adjust, agentScores, dayList, mine, status,
  };
}
