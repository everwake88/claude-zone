// Every HTTP endpoint the dashboard and n8n use.
import { Router, readJson, sendJson, securityHeaders, applyCors, clientIp, createLimiter, createStatic } from './http.js';
import { HttpError, badRequest, forbidden, notFound } from './errors.js';
import { safeEqual } from './auth.js';
import { isSupervisor, isDeveloper } from './desk.js';
import { CONV_FIELDS, CONV_FROM, teamSnapshot, publicUser, dayWindow } from './views.js';
import { publicSettings, HANDOVER_DEFAULTS, QA_DEFAULTS } from './settings.js';
import { dayReport, agentsCsv } from './reports.js';
import { journey } from './journey.js';
import { canSeeAiCosts, ingestRuns, aiCostReport, aiChat, loadPricing, savePricing } from './aicosts.js';
import { createWhispers } from './whispers.js';
import {
  logAuth, KEY_FORMAT, cleanKey, newDeveloperKey, relockDeveloperKey, checkDeveloperKey, unseal,
} from './accounts.js';

const THREAD_NOTES = [
  'opened', 'assigned', 'returned', 'transfer_requested', 'transfer_accepted', 'transfer_declined',
  'transfer_expired', 'transfer_cancelled', 'late', 'category', 'closed', 'no_target', 'send_failed',
];

export function createApi({ db, desk, settings, clock, config, hub = null, qa = null, log = console }) {
  const router = new Router();
  const loginLimiter = createLimiter({ windowMs: 15 * 60_000, max: 10 });
  const ipLimiter = createLimiter({ windowMs: 15 * 60_000, max: 60 });
  const forgotLimiter = createLimiter({ windowMs: 60 * 60_000, max: 5 });
  const keyLimiter = createLimiter({ windowMs: 15 * 60_000, max: 5 }); // developer key tries
  setInterval(() => {
    loginLimiter.sweep();
    ipLimiter.sweep();
    forgotLimiter.sweep();
    keyLimiter.sweep();
  }, 60_000).unref();

  // ---- who may see what ----------------------------------------------------

  async function canView(auth, convId) {
    if (isSupervisor(auth.user)) return true;
    const row = await db.one(
      `SELECT c.id FROM desk.conversations c
        WHERE c.id = $1 AND (
          (c.status = 'assigned' AND c.assigned_to = $2)
          OR EXISTS (SELECT 1 FROM desk.transfer_requests tr
                      WHERE tr.conversation_id = c.id AND tr.to_user = $2 AND tr.status = 'pending')
          OR (c.status = 'closed' AND (c.closed_by = $2 OR c.assigned_to = $2))
          -- earlier chats with a customer you are serving right now
          OR EXISTS (SELECT 1 FROM desk.conversations o
                      WHERE o.channel = c.channel AND o.external_id = c.external_id
                        AND o.status = 'assigned' AND o.assigned_to = $2)
        )`,
      [convId, auth.user.id],
    );
    return !!row;
  }

  const requireSupervisor = (auth) => {
    if (!isSupervisor(auth.user)) throw forbidden('Supervisors only.');
  };
  const requireAdmin = (auth) => {
    if (auth.user.role !== 'admin' && !isDeveloper(auth.user)) throw forbidden('Admins only.');
  };
  const requireDeveloper = (auth) => {
    if (!isDeveloper(auth.user)) throw notFound('No such endpoint.');
  };
  const requireAiCosts = (auth) => {
    if (!canSeeAiCosts(auth.user, config)) throw forbidden('This page is not available for your account.');
  };
  const id = (v) => {
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n <= 0) throw notFound();
    return n;
  };

  // ---- public ----------------------------------------------------------------

  router.add('GET', '/api/health', async () => ({ ok: true, time: clock.now() }), { public: true });

  router.add(
    'POST',
    '/api/auth/login',
    async ({ req, body }) => {
      const ip = clientIp(req, config.trustProxy);
      const key = `${ip}|${String(body.username || '').toLowerCase()}`;
      if (!ipLimiter.hit(ip) || !loginLimiter.hit(key)) {
        throw new HttpError(429, 'Too many attempts. Wait 15 minutes, or ask your supervisor to reset your password.');
      }
      const result = await desk.login({
        username: body.username, password: body.password, ip, userAgent: req.headers['user-agent'],
      });
      loginLimiter.clear(key);
      return result;
    },
    { public: true },
  );

  // "I forgot my password": goes to the supervisors as a request. Same answer
  // whether or not the username exists.
  router.add(
    'POST',
    '/api/auth/forgot',
    async ({ req, body }) => {
      const ip = clientIp(req, config.trustProxy);
      if (!ipLimiter.hit(ip) || !forgotLimiter.hit(ip)) {
        throw new HttpError(429, 'Too many requests. Wait a while, or ask your supervisor in person.');
      }
      return desk.forgotPassword({ username: body.username, ip, userAgent: req.headers['user-agent'] });
    },
    { public: true },
  );

  // ---- from n8n --------------------------------------------------------------

  router.add('GET', '/api/ingest/ping', async () => ({ ok: true, desk: 'Desk' }), { ingest: true });
  router.add('POST', '/api/ingest/handoff', async ({ body }) => desk.ingestHandoff(body), {
    ingest: true, limit: 512 * 1024,
  });
  router.add('POST', '/api/ingest/message', async ({ body }) => desk.ingestMessage(body), { ingest: true });
  // From the AI agents (V4): one record per turn, sent as the turn ends.
  router.add('POST', '/api/ingest/ai-runs', async ({ body }) => ingestRuns(db, body), {
    ingest: true, limit: 8 * 1024 * 1024,
  });

  // ---- me --------------------------------------------------------------------

  // `firstSignIn` routes are all a one-time-password session may use until
  // the person has chosen their own password.
  router.add('POST', '/api/auth/logout', async ({ auth }) => {
    await desk.logout(auth);
    return { ok: true };
  }, { firstSignIn: true });
  router.add('GET', '/api/me', async ({ auth }) => {
    const me = await desk.me(auth);
    return {
      ...me,
      can_see_ai_costs: canSeeAiCosts(auth.user, config),
      // The agent's own QA scores (today and the last 30 days).
      qa: qa ? await qa.mine(auth.user.id, clock.now(), me.settings.timezone) : null,
    };
  }, { firstSignIn: true });
  router.add('POST', '/api/me/first-password', async ({ auth, body }) => desk.setFirstPassword(auth, body.next), {
    firstSignIn: true,
  });
  router.add('POST', '/api/me/status', async ({ auth, body }) => ({ state: await desk.setStatus(auth, body.status) }));
  router.add('POST', '/api/me/heartbeat', async ({ auth }) => {
    await desk.touch(auth);
    return { ok: true, server_time: clock.now() };
  }, { firstSignIn: true });
  router.add('POST', '/api/me/activity', async ({ auth, body }) => {
    await desk.recordActivity(auth, body.k, body.ms);
    return { ok: true };
  });
  router.add('POST', '/api/me/password', async ({ auth, body }) => {
    await desk.changeOwnPassword(auth, body.current, body.next);
    return { ok: true };
  });

  router.add('GET', '/api/team', async () => ({ team: await teamSnapshot(db, await settings.get()) }));
  router.add('GET', '/api/settings', async () => ({ settings: publicSettings(await settings.get()) }));
  router.add('PUT', '/api/settings', async ({ auth, body }) => {
    requireAdmin(auth);
    const next = publicSettings(await settings.update(body));
    hub?.toAll({ t: 'settings', settings: next }); // every open dashboard redraws its countdowns
    return { settings: next };
  });

  // ---- whispers (private staff messages) -------------------------------------

  const whispers = createWhispers({ db, hub, settings, clock, canView });
  router.add('GET', '/api/whispers', async ({ auth }) => whispers.list(auth));
  router.add('PUT', '/api/whispers/agents', async ({ auth, body }) => whispers.setAgentWhispers(auth, body.on));
  router.add('GET', '/api/whispers/:id', async ({ auth, params, query }) =>
    whispers.thread(auth, id(params.id), query.get('before')),
  );
  router.add('POST', '/api/whispers', async ({ auth, body }) => whispers.send(auth, body));
  router.add('POST', '/api/whispers/:id/read', async ({ auth, params }) => whispers.markRead(auth, id(params.id)));

  // ---- conversations -------------------------------------------------------

  router.add('GET', '/api/conversations', async ({ auth, query }) => {
    const scope = query.get('scope') || 'mine';
    const s = await settings.get();
    const where = [];
    const params = [];
    const p = (v) => {
      params.push(v);
      return `$${params.length}`;
    };
    if (scope === 'mine') {
      where.push(`c.status = 'assigned' AND c.assigned_to = ${p(auth.user.id)}`);
    } else if (scope === 'incoming') {
      where.push(
        `EXISTS (SELECT 1 FROM desk.transfer_requests x WHERE x.conversation_id = c.id
                  AND x.to_user = ${p(auth.user.id)} AND x.status = 'pending')`,
      );
    } else {
      requireSupervisor(auth);
      if (scope === 'open') where.push(`c.status <> 'closed'`);
      else if (scope === 'queue') where.push(`c.status = 'queued'`);
      else if (scope === 'late') where.push(`c.status <> 'closed' AND c.breached_at IS NOT NULL`);
      else if (scope === 'day') {
        const win = await dayWindow(db, clock.now(), s.timezone, query.get('date') || null);
        where.push(`c.opened_at >= ${p(win.start)} AND c.opened_at < ${p(win.end)}`);
      } else throw badRequest('Unknown scope.');
      const agent = query.get('agent');
      if (agent) where.push(`c.assigned_to = ${p(id(agent))}`);
      const q = (query.get('q') || '').trim();
      if (q) {
        const like = p(`%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`);
        where.push(`(c.customer_name ILIKE ${like} OR c.customer_phone ILIKE ${like} OR c.external_id ILIKE ${like})`);
      }
    }
    const rows = await db.q(
      `SELECT ${CONV_FIELDS} ${CONV_FROM}
        WHERE ${where.join(' AND ')}
        ORDER BY c.waiting_since ASC NULLS LAST, c.last_message_at DESC NULLS LAST, c.id DESC
        LIMIT 1000`,
      params,
    );
    return { conversations: rows, server_time: clock.now() };
  });

  router.add('GET', '/api/conversations/:id', async ({ auth, params }) => {
    const convId = id(params.id);
    if (!(await canView(auth, convId))) throw forbidden('This chat is not in your queue.');
    const [conversation, messages, notes] = await Promise.all([
      db.one(`SELECT ${CONV_FIELDS} ${CONV_FROM} WHERE c.id = $1`, [convId]),
      db.q(
        `SELECT * FROM (
           SELECT m.id, m.conversation_id, m.sender, m.user_id, u.full_name AS author_name,
                  m.body, m.delivery, m.error, m.created_at
             FROM desk.messages m LEFT JOIN desk.users u ON u.id = m.user_id
            WHERE m.conversation_id = $1
            ORDER BY m.created_at DESC, m.id DESC
            LIMIT 400) x
          ORDER BY created_at, id`,
        [convId],
      ),
      db.q(
        `SELECT id, conversation_id, type, user_id, actor_id, data, created_at
           FROM desk.events WHERE conversation_id = $1 AND type = ANY($2) ORDER BY id`,
        [convId, THREAD_NOTES],
      ),
    ]);
    if (!conversation) throw notFound();
    const previous = await db.q(
      `SELECT c.id, c.category, c.opened_at, c.closed_at, u.full_name AS closed_by_name, c.last_preview
         FROM desk.conversations c LEFT JOIN desk.users u ON u.id = c.closed_by
        WHERE c.channel = $1 AND c.external_id = $2 AND c.id <> $3 AND c.opened_at < $4
        ORDER BY c.opened_at DESC LIMIT 10`,
      [conversation.channel, conversation.external_id, convId, conversation.opened_at],
    );
    const review = qa ? await qa.forChat(auth, convId) : null;
    return { conversation, messages, notes, previous, qa: review, server_time: clock.now() };
  });

  // ---- QA (quality scores of resolved chats) ---------------------------------

  const needQa = () => {
    if (!qa) throw notFound('QA is not available.');
    return qa;
  };
  router.add('POST', '/api/qa/:id/score', async ({ auth, params }) => ({ qa: await needQa().ask(auth, id(params.id)) }));
  router.add('PUT', '/api/qa/:id', async ({ auth, params, body }) => ({ qa: await needQa().adjust(auth, id(params.id), body) }));

  router.add('GET', '/api/conversations/:id/journey', async ({ auth, params }) => {
    requireSupervisor(auth);
    const j = await journey(db, id(params.id), { at: clock.now(), s: await settings.get() });
    if (!j) throw notFound();
    return j;
  });

  router.add('POST', '/api/conversations/:id/messages', async ({ auth, params, body }) => {
    const { message } = await desk.sendReply(auth, id(params.id), body.text);
    return { message };
  });
  router.add('POST', '/api/messages/:id/retry', async ({ auth, params }) => {
    const { message } = await desk.retryMessage(auth, id(params.id));
    return { message };
  });
  router.add('POST', '/api/conversations/:id/read', async ({ auth, params }) => {
    await desk.markRead(auth, id(params.id));
    return { ok: true };
  });
  router.add('POST', '/api/conversations/:id/category', async ({ auth, params, body }) => {
    await desk.setCategory(auth, id(params.id), body.category);
    return { ok: true };
  });
  router.add('POST', '/api/conversations/:id/close', async ({ auth, params, body }) => {
    await desk.close(auth, id(params.id), body.note);
    return { ok: true };
  });
  router.add('POST', '/api/conversations/:id/transfer', async ({ auth, params, body }) => ({
    request: await desk.requestTransfer(auth, id(params.id), body.to, body.note),
  }));
  router.add('POST', '/api/conversations/:id/assign', async ({ auth, params, body }) => {
    await desk.supervisorAssign(auth, id(params.id), body.to);
    return { ok: true };
  });
  router.add('POST', '/api/conversations/:id/requeue', async ({ auth, params }) => {
    await desk.supervisorRequeue(auth, id(params.id));
    return { ok: true };
  });

  router.add('POST', '/api/transfers/:id/accept', async ({ auth, params }) =>
    desk.respondTransfer(auth, id(params.id), true),
  );
  router.add('POST', '/api/transfers/:id/decline', async ({ auth, params }) =>
    desk.respondTransfer(auth, id(params.id), false),
  );
  router.add('POST', '/api/transfers/:id/cancel', async ({ auth, params }) => {
    await desk.cancelTransfer(auth, id(params.id));
    return { ok: true };
  });

  // ---- supervisors ---------------------------------------------------------

  router.add('GET', '/api/board', async ({ auth }) => {
    requireSupervisor(auth);
    const s = await settings.get();
    const at = clock.now();
    const win = await dayWindow(db, at, s.timezone);
    const [team, conversations, today] = await Promise.all([
      teamSnapshot(db, s),
      db.q(
        `SELECT ${CONV_FIELDS} ${CONV_FROM} WHERE c.status <> 'closed'
          ORDER BY c.waiting_since ASC NULLS LAST, c.last_message_at DESC NULLS LAST LIMIT 2000`,
      ),
      db.one(
        `SELECT
           (SELECT count(*) FROM desk.conversations WHERE opened_at >= $1 AND opened_at < $2)::int AS new_chats,
           (SELECT count(DISTINCT conversation_id) FROM desk.messages
             WHERE sender = 'agent' AND delivery = 'sent' AND created_at >= $1 AND created_at < $2)::int AS handled,
           (SELECT count(*) FROM desk.conversations WHERE closed_at >= $1 AND closed_at < $2)::int AS resolved,
           (SELECT count(*) FROM desk.events WHERE type = 'replied' AND created_at >= $1 AND created_at < $2)::int AS answered,
           (SELECT count(*) FROM desk.events WHERE type = 'replied' AND created_at >= $1 AND created_at < $2
               AND (data->>'late_ms')::numeric > 0)::int AS late_replies,
           (SELECT avg((data->>'wait_ms')::numeric)::bigint FROM desk.events
             WHERE type = 'replied' AND created_at >= $1 AND created_at < $2) AS avg_wait_ms`,
        [win.start, win.end],
      ),
    ]);
    return { team, conversations, today, server_time: at, settings: publicSettings(s) };
  });

  router.add('POST', '/api/agents/:id/not-ready', async ({ auth, params }) => {
    await desk.supervisorSetStatus(auth, id(params.id), 'not_ready');
    return { ok: true };
  });

  router.add('GET', '/api/reports/day', async ({ auth, query }) => {
    requireSupervisor(auth);
    const date = query.get('date');
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw badRequest('Date must look like 2026-10-11.');
    const report = await dayReport(db, { at: clock.now(), s: await settings.get(), date });
    if (qa) report.qa = { agents: await qa.agentScores(report.date), chats: await qa.dayList(report.date) };
    return report;
  });

  router.add(
    'GET',
    '/api/reports/day.csv',
    async ({ auth, query, res }) => {
      requireSupervisor(auth);
      const date = query.get('date');
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw badRequest('Date must look like 2026-10-11.');
      const s = await settings.get();
      const report = await dayReport(db, { at: clock.now(), s, date });
      if (qa) report.qa = { agents: await qa.agentScores(report.date) };
      res.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="desk-agents-${report.date}.csv"`,
        'cache-control': 'no-store',
      });
      res.end(agentsCsv(report, s.timezone));
    },
    { raw: true },
  );

  // ---- AI costs (only the usernames in AI_COSTS_USERS) ----------------------

  router.add('GET', '/api/ai-costs', async ({ auth, query }) => {
    requireAiCosts(auth);
    const s = await settings.get();
    return aiCostReport(db, {
      at: clock.now(),
      tz: s.timezone,
      from: query.get('from'),
      to: query.get('to'),
      page: query.get('page'),
      outcome: query.get('outcome') || null,
      channel: query.get('channel') || null,
      q: query.get('q') || '',
      sort: query.get('sort') === 'cost' ? 'cost' : 'time',
      view: query.get('view') === 'chats' ? 'chats' : 'replies',
    });
  });
  // one customer's whole chat with the AI: every reply and what it cost
  router.add('GET', '/api/ai-costs/chat', async ({ auth, query }) => {
    requireAiCosts(auth);
    return aiChat(db, { channel: query.get('channel') || '', externalId: query.get('external_id') });
  });
  router.add('GET', '/api/ai-costs/pricing', async ({ auth }) => {
    requireAiCosts(auth);
    return loadPricing(db);
  });
  router.add('PUT', '/api/ai-costs/pricing', async ({ auth, body }) => {
    requireAiCosts(auth);
    return savePricing(db, body);
  });

  router.add('GET', '/api/users', async ({ auth }) => {
    requireSupervisor(auth);
    const dev = isDeveloper(auth.user);
    const rows = await db.q(
      `SELECT u.*, (SELECT max(checked_in_at) FROM desk.sessions s WHERE s.user_id = u.id) AS last_login
         FROM desk.users u WHERE $1 OR u.role <> 'developer'
        ORDER BY u.is_active DESC, u.full_name`,
      [dev],
    );
    return {
      users: rows.map((u) => ({
        ...publicUser(u),
        last_login: u.last_login,
        created_at: u.created_at,
        temp_issued_at: u.temp_issued_at,
        temp_expires_at: u.temp_expires_at,
        temp_used_at: u.temp_used_at,
        password_set_at: u.password_set_at,
      })),
    };
  });
  router.add('POST', '/api/users', async ({ auth, body }) => {
    requireSupervisor(auth);
    return desk.createUser(auth, body);
  });
  router.add('PATCH', '/api/users/:id', async ({ auth, params, body }) => {
    requireSupervisor(auth);
    return desk.updateUser(auth, id(params.id), body);
  });

  // ---- forgotten passwords (supervisors answer them) ---------------------------

  router.add('GET', '/api/password-requests', async ({ auth }) => {
    requireSupervisor(auth);
    return desk.passwordRequests(auth);
  });
  router.add('POST', '/api/password-requests/:id/resolve', async ({ auth, params, body }) => {
    requireSupervisor(auth);
    return desk.resolvePasswordRequest(auth, id(params.id), body.action);
  });

  // ---- developer ---------------------------------------------------------------
  // Everyone's account history, sign-ins and working hours. To anyone else
  // these endpoints do not exist.

  const EVENT_TYPES = new Set([
    'account_created', 'password_reset', 'temp_password_used', 'password_set', 'password_changed', 'login',
    'login_failed', 'forgot_requested', 'forgot_dismissed', 'account_suspended', 'account_restored',
    'role_changed', 'account_edited', 'shift_set', 'dashboard_open', 'secret_revealed', 'key_set', 'key_failed',
  ]);

  router.add('GET', '/api/dev/accounts', async ({ auth }) => {
    requireDeveloper(auth);
    const rows = await db.q(
      `SELECT u.id, u.employee_id, u.username, u.full_name, u.role, u.max_chats, u.is_active, u.created_at,
              u.must_change_password, u.temp_issued_at, u.temp_expires_at, u.temp_used_at, u.password_set_at,
              u.shift, ib.full_name AS temp_issued_by_name,
              (SELECT max(checked_in_at) FROM desk.sessions s WHERE s.user_id = u.id) AS last_login,
              (SELECT max(s.checked_in_at) FROM desk.sessions s
                WHERE s.user_id = u.id AND s.checked_out_at IS NULL) AS online_since,
              (SELECT json_build_object('id', a.id, 'full_name', a.full_name, 'role', a.role, 'at', e.created_at)
                 FROM desk.auth_events e LEFT JOIN desk.users a ON a.id = e.actor_id
                WHERE e.user_id = u.id AND e.type = 'account_created' ORDER BY e.id LIMIT 1) AS created_by,
              (SELECT e.id FROM desk.auth_events e
                WHERE e.user_id = u.id AND e.secret_enc IS NOT NULL ORDER BY e.id DESC LIMIT 1) AS temp_event_id
         FROM desk.users u LEFT JOIN desk.users ib ON ib.id = u.temp_issued_by
        ORDER BY u.is_active DESC, u.full_name`,
    );
    return { accounts: rows, timezone: (await settings.get()).timezone };
  });

  router.add('GET', '/api/dev/events', async ({ auth, query }) => {
    requireDeveloper(auth);
    const types = (query.get('type') || '').split(',').map((t) => t.trim()).filter((t) => EVENT_TYPES.has(t));
    const user = query.get('user') ? id(query.get('user')) : null;
    const before = query.get('before') ? id(query.get('before')) : null;
    const rows = await db.q(
      `SELECT e.id, e.type, e.user_id, u.full_name AS user_name, u.username AS user_username, u.role AS user_role,
              e.actor_id, a.full_name AS actor_name, a.role AS actor_role, e.username, e.created_at,
              e.ip, e.user_agent, e.off_hours, e.data, (e.secret_enc IS NOT NULL) AS has_secret
         FROM desk.auth_events e
         LEFT JOIN desk.users u ON u.id = e.user_id
         LEFT JOIN desk.users a ON a.id = e.actor_id
        WHERE ($1::text[] IS NULL OR e.type = ANY($1))
          AND ($2::int IS NULL OR e.user_id = $2 OR e.actor_id = $2)
          AND (NOT $3 OR e.off_hours IS TRUE)
          AND ($4::bigint IS NULL OR e.id < $4)
        ORDER BY e.id DESC LIMIT 201`,
      [types.length ? types : null, user, query.get('off_hours') === '1', before],
    );
    return { events: rows.slice(0, 200), older: rows.length > 200 };
  });

  router.add('GET', '/api/dev/sessions', async ({ auth, query }) => {
    requireDeveloper(auth);
    const s = await settings.get();
    const at = clock.now();
    const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null);
    const to = await dayWindow(db, at, s.timezone, day(query.get('to')));
    const from = day(query.get('from'))
      ? await dayWindow(db, at, s.timezone, day(query.get('from')))
      : { start: new Date(new Date(to.end).getTime() - 7 * 86400_000) };
    const user = query.get('user') ? id(query.get('user')) : null;
    const rows = await db.q(
      `SELECT s.id, s.user_id, u.full_name, u.username, u.employee_id, u.role,
              s.checked_in_at, s.checked_out_at, s.checkout_reason, s.last_seen_at, s.ip, s.user_agent, s.off_hours,
              (SELECT count(*) FROM desk.auth_events e
                WHERE e.type = 'dashboard_open' AND e.data->>'session' = s.id::text)::int AS off_hours_opens
         FROM desk.sessions s JOIN desk.users u ON u.id = s.user_id
        WHERE s.checked_in_at >= $1 AND s.checked_in_at < $2
          AND ($3::int IS NULL OR s.user_id = $3)
          AND (NOT $4 OR s.off_hours IS TRUE OR EXISTS (
                SELECT 1 FROM desk.auth_events e WHERE e.type = 'dashboard_open' AND e.data->>'session' = s.id::text))
        ORDER BY s.checked_in_at DESC LIMIT 1000`,
      [from.start, to.end, user, query.get('off_hours') === '1'],
    );
    return { sessions: rows, from: from.start, to: to.end, server_time: at };
  });

  router.add('PUT', '/api/dev/shifts/:id', async ({ auth, params, body }) => {
    requireDeveloper(auth);
    return desk.setShift(auth, id(params.id), body.shift);
  });

  // AI hand-over and QA (Developer → AI & QA).
  async function aiSettings() {
    const s = await settings.get(undefined, { fresh: true });
    const { start } = await dayWindow(db, clock.now(), s.timezone);
    const handed = await db.one(
      `SELECT count(*) FILTER (WHERE created_at >= $1)::int AS today,
              count(*)::int AS last_30_days
         FROM desk.events WHERE type = 'opened' AND data->>'by' = 'ai_limit' AND created_at >= $2`,
      [start, new Date(clock.now().getTime() - 30 * 86400_000)],
    );
    return {
      ai_handover: s.ai_handover,
      handover_defaults: HANDOVER_DEFAULTS,
      handed_over: handed,
      qa: s.qa,
      qa_defaults: QA_DEFAULTS,
      qa_status: qa ? await qa.status() : null,
    };
  }
  router.add('GET', '/api/dev/ai-settings', async ({ auth }) => {
    requireDeveloper(auth);
    return aiSettings();
  });
  router.add('PUT', '/api/dev/ai-settings', async ({ auth, body }) => {
    requireDeveloper(auth);
    await settings.updateDev({ ai_handover: body.ai_handover, qa: body.qa });
    return aiSettings();
  });

  const devKey = () => db.one('SELECT * FROM desk.developer_key WHERE id = 1');

  router.add('GET', '/api/dev/key', async ({ auth }) => {
    requireDeveloper(auth);
    const row = await devKey();
    return { set: !!row, set_at: row?.set_at ?? null };
  });

  // Set the 16-digit key the first time, or change it (the current one is needed).
  router.add('PUT', '/api/dev/key', async ({ auth, req, body }) => {
    requireDeveloper(auth);
    const next = cleanKey(body.next);
    if (!KEY_FORMAT.test(next)) throw badRequest('The developer key is exactly 16 digits.');
    const row = await devKey();
    const at = clock.now();
    if (row) {
      if (!keyLimiter.hit(`key|${auth.user.id}`)) throw new HttpError(429, 'Too many tries. Wait 15 minutes.');
      const current = cleanKey(body.current);
      if (!(await checkDeveloperKey(row, current))) {
        await logAuth(db, { type: 'key_failed', user: auth.user.id, at, ip: clientIp(req, config.trustProxy), data: { for: 'change' } });
        throw forbidden('The current developer key is not right.');
      }
      const k = await relockDeveloperKey(row, current, next);
      await db.q(
        `UPDATE desk.developer_key SET key_hash = $1, kdf_salt = $2, private_key_enc = $3, set_at = $4, set_by = $5 WHERE id = 1`,
        [k.key_hash, k.kdf_salt, k.private_key_enc, at, auth.user.id],
      );
    } else {
      const k = await newDeveloperKey(next);
      await db.q(
        `INSERT INTO desk.developer_key (id, key_hash, kdf_salt, public_key, private_key_enc, set_at, set_by)
         VALUES (1, $1, $2, $3, $4, $5, $6)`,
        [k.key_hash, k.kdf_salt, k.public_key, k.private_key_enc, at, auth.user.id],
      );
    }
    await logAuth(db, { type: 'key_set', user: auth.user.id, at, data: { changed: !!row } });
    return { set: true, set_at: at };
  });

  // Shows a one-time password from the history. Needs the developer key, every time.
  router.add('POST', '/api/dev/reveal', async ({ auth, req, body }) => {
    requireDeveloper(auth);
    const row = await devKey();
    if (!row) throw badRequest('Set your developer key first.');
    if (!keyLimiter.hit(`key|${auth.user.id}`)) throw new HttpError(429, 'Too many tries. Wait 15 minutes.');
    const ev = await db.one('SELECT id, user_id, secret_enc FROM desk.auth_events WHERE id = $1', [id(body.event_id)]);
    if (!ev?.secret_enc) throw notFound('There is no one-time password on this line.');
    const at = clock.now();
    const key = cleanKey(body.key);
    if (!KEY_FORMAT.test(key) || !(await checkDeveloperKey(row, key))) {
      await logAuth(db, { type: 'key_failed', user: auth.user.id, at, ip: clientIp(req, config.trustProxy), data: { for: 'reveal', event: ev.id } });
      throw forbidden('That is not your developer key.');
    }
    const password = await unseal(row, key, ev.secret_enc);
    keyLimiter.clear(`key|${auth.user.id}`);
    await logAuth(db, { type: 'secret_revealed', user: ev.user_id, actor: auth.user.id, at, data: { event: ev.id } });
    return { password };
  });

  // ---- request handling --------------------------------------------------------

  const serveStatic = config.serveWeb
    ? createStatic(config.webDir, {
        csp: (req) => {
          const host = req.headers.host;
          const ws = host ? ` wss://${host} ws://${host}` : '';
          return [
            "default-src 'self'",
            "script-src 'self'",
            "style-src 'self'",
            "img-src 'self' data:",
            `connect-src 'self'${ws}`,
            "font-src 'self'",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
          ].join('; ');
        },
      })
    : null;

  async function handle(req, res) {
    securityHeaders(res);
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return sendJson(res, 400, { error: 'Bad URL.' });
    }
    const pathname = url.pathname;

    if (pathname.startsWith('/api/')) {
      applyCors(req, res, config.corsOrigins);
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
      }
      try {
        const found = router.match(req.method, pathname);
        if (!found) throw notFound('No such endpoint.');
        if (found.methodNotAllowed) throw new HttpError(405, 'Method not allowed.');
        const { route, params } = found;
        let auth = null;
        if (route.opts.ingest) {
          if (!config.ingestSecret) {
            throw new HttpError(503, 'Set DESK_INGEST_SECRET on the server to accept data from n8n.');
          }
          const given = req.headers['x-desk-secret'] || '';
          if (!safeEqual(given, config.ingestSecret)) throw new HttpError(401, 'Wrong or missing X-Desk-Secret.');
        } else if (!route.opts.public) {
          const header = String(req.headers.authorization || '');
          const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
          auth = await desk.authenticate(token);
          if (!auth) throw new HttpError(401, 'Your session ended. Please sign in again.', { signed_out: true });
          if (auth.user.must_change_password && !route.opts.firstSignIn) {
            throw new HttpError(403, 'Choose your own password first.', { must_change_password: true });
          }
        }
        const body =
          req.method === 'GET' || req.method === 'HEAD' ? {} : await readJson(req, route.opts.limit || 64 * 1024);
        const result = await route.handler({ req, res, params, query: url.searchParams, body, auth });
        if (route.opts.raw) return;
        return sendJson(res, 200, result);
      } catch (err) {
        if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message, ...err.extra });
        log.error?.('[api]', req.method, pathname, err);
        return sendJson(res, 500, { error: 'Something went wrong on the server. Try again in a moment.' });
      }
    }

    if (serveStatic && (await serveStatic(req, res, pathname))) return;
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }

  return { handle, canView };
}
