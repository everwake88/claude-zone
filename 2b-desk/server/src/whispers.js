// Whispers: short private messages between staff, never seen by customers.
//
// Who may whisper to whom:
//   - a supervisor (or admin) and anyone on the team: always;
//   - an agent and a supervisor: always (an agent can always ask for help);
//   - two agents: only while agent whispers are switched on. A supervisor
//     switches this on and off for the whole team. While it is off, old
//     agent-to-agent threads stay readable but nobody can add to them.
// Each whisper is between two people only; nobody else reads it.
// A whisper may point at a chat ("about this customer") the sender can open.
import { badRequest, forbidden, notFound } from './errors.js';
import { isSupervisor } from './desk.js';
import { publicSettings } from './settings.js';

export const MAX_WHISPER = 1000;
export const AGENT_WHISPERS_OFF =
  'Whispers between agents are switched off by your supervisor. You can still whisper to a supervisor.';
const PAGE = 100;

const ROW = `w.id, w.from_user, w.to_user, w.body, w.conversation_id, w.created_at, w.read_at,
  fu.full_name AS from_name,
  CASE WHEN c.id IS NULL THEN NULL ELSE json_build_object(
    'id', c.id, 'customer_name', c.customer_name, 'customer_phone', c.customer_phone,
    'channel', c.channel, 'external_id', c.external_id, 'status', c.status) END AS about`;
const FROM = `desk.whispers w
  JOIN desk.users fu ON fu.id = w.from_user
  LEFT JOIN desk.conversations c ON c.id = w.conversation_id`;

function clean(v) {
  return String(v ?? '').replace(/\u0000/g, '').trim().slice(0, MAX_WHISPER);
}

// null when `me` may whisper to `other`, otherwise the reason (shown as is).
export function whisperBlock(me, other, s) {
  if (!other || other.is_active === false) return 'That person is no longer on the team.';
  if (Number(other.id) === Number(me.id)) return 'You cannot whisper to yourself.';
  if (me.role === 'developer') return 'The developer account only watches.';
  if (other.role === 'developer') return 'That person is no longer on the team.';
  if (isSupervisor(me) || isSupervisor(other)) return null;
  return s.agent_whispers === false ? AGENT_WHISPERS_OFF : null;
}

export function createWhispers({ db, hub = null, settings, clock, canView }) {
  const person = (id) =>
    db.one('SELECT id, full_name, role, is_active FROM desk.users WHERE id = $1', [id]);

  const pairWhere = `LEAST(w.from_user, w.to_user) = LEAST($1::int, $2::int)
                 AND GREATEST(w.from_user, w.to_user) = GREATEST($1::int, $2::int)`;

  // Everyone I have whispered with: the last whisper and how many I haven't read.
  async function list(auth) {
    const me = auth.user.id;
    const rows = await db.q(
      `WITH mine AS (
         SELECT w.*, CASE WHEN w.from_user = $1 THEN w.to_user ELSE w.from_user END AS other
           FROM desk.whispers w WHERE w.from_user = $1 OR w.to_user = $1
       ), last AS (
         SELECT DISTINCT ON (other) other, id, body, from_user, created_at, read_at
           FROM mine ORDER BY other, id DESC
       ), unread AS (
         SELECT other, count(*)::int AS n FROM mine
          WHERE to_user = $1 AND read_at IS NULL GROUP BY other
       )
       SELECT l.other AS user_id, u.full_name, u.role, u.is_active,
              l.id AS last_id, l.body AS last_body, l.from_user AS last_from,
              l.created_at AS last_at, l.read_at AS last_read_at,
              COALESCE(n.n, 0) AS unread
         FROM last l
         JOIN desk.users u ON u.id = l.other
         LEFT JOIN unread n ON n.other = l.other
        ORDER BY l.id DESC
        LIMIT 200`,
      [me],
    );
    const s = await settings.get();
    return {
      threads: rows.map((r) => ({ ...r, can_send: !whisperBlock(auth.user, { id: r.user_id, ...r }, s) })),
      agent_whispers: s.agent_whispers !== false,
    };
  }

  // One thread, oldest first, PAGE at a time (`before` = an id to page back from).
  async function thread(auth, otherId, before = null) {
    const other = await person(otherId);
    if (!other) throw notFound('No such person.');
    const b = before == null || before === '' ? null : Number(before);
    if (b !== null && !Number.isSafeInteger(b)) throw badRequest('Bad page.');
    const rows = await db.q(
      `SELECT ${ROW} FROM ${FROM}
        WHERE ${pairWhere} AND ($3::bigint IS NULL OR w.id < $3)
        ORDER BY w.id DESC LIMIT ${PAGE + 1}`,
      [auth.user.id, other.id, b],
    );
    const older = rows.length > PAGE;
    const s = await settings.get();
    const reason = whisperBlock(auth.user, other, s);
    return {
      with: { id: other.id, full_name: other.full_name, role: other.role, is_active: other.is_active },
      whispers: rows.slice(0, PAGE).reverse(),
      older,
      can_send: !reason,
      blocked: reason,
    };
  }

  async function send(auth, body = {}) {
    const to = Number(body.to ?? body.to_user);
    if (!Number.isSafeInteger(to) || to <= 0) throw badRequest('Choose who to whisper to.');
    const other = await person(to);
    if (!other) throw notFound('No such person.');
    const reason = whisperBlock(auth.user, other, await settings.get());
    if (reason) throw (Number(other.id) === auth.user.id ? badRequest(reason) : forbidden(reason));
    const text = clean(body.text ?? body.body);
    if (!text) throw badRequest('Write something first.');

    let convId = null;
    if (body.conversation_id != null && body.conversation_id !== '') {
      convId = Number(body.conversation_id);
      if (!Number.isSafeInteger(convId) || convId <= 0) throw badRequest('That chat does not exist.');
      const exists = await db.one('SELECT id FROM desk.conversations WHERE id = $1', [convId]);
      if (!exists) throw notFound('That chat does not exist.');
      if (!(await canView(auth, convId))) throw forbidden('You can only whisper about a chat you can open.');
    }

    const { id } = await db.one(
      `INSERT INTO desk.whispers (from_user, to_user, body, conversation_id, created_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [auth.user.id, other.id, text, convId, clock.now()],
    );
    const whisper = await db.one(`SELECT ${ROW} FROM ${FROM} WHERE w.id = $1`, [id]);
    hub?.toUser(other.id, { t: 'whisper', whisper });
    hub?.toUser(auth.user.id, { t: 'whisper', whisper }); // my other open tabs
    return { whisper };
  }

  // I have read everything `otherId` whispered to me.
  async function markRead(auth, otherId) {
    const at = clock.now();
    const rows = await db.q(
      `UPDATE desk.whispers SET read_at = $3
        WHERE to_user = $1 AND from_user = $2 AND read_at IS NULL
        RETURNING id`,
      [auth.user.id, otherId, at],
    );
    if (rows.length) {
      const upto = Math.max(...rows.map((r) => Number(r.id)));
      const payload = { t: 'whisper_read', reader: auth.user.id, writer: Number(otherId), upto, at };
      hub?.toUser(otherId, payload); // "Seen" for the sender
      hub?.toUser(auth.user.id, payload); // clears the badge in my other tabs
    }
    return { ok: true, marked: rows.length };
  }

  // A supervisor lets agents whisper to each other, or stops it.
  async function setAgentWhispers(auth, on) {
    if (!isSupervisor(auth.user) || auth.user.role === 'developer') {
      throw forbidden('Only a supervisor can switch whispers between agents.');
    }
    if (typeof on !== 'boolean') throw badRequest('Say on (true) or off (false).');
    const before = await settings.get(db, { fresh: true });
    const next = publicSettings(await settings.update({ agent_whispers: on }));
    if ((before.agent_whispers !== false) !== on) {
      await db.q(
        `INSERT INTO desk.events (type, actor_id, data, created_at) VALUES ('whispers_switched', $1, $2, $3)`,
        [auth.user.id, JSON.stringify({ agent_whispers: on }), clock.now()],
      );
      hub?.toAll({
        t: 'settings',
        settings: next,
        changed: { key: 'agent_whispers', on, by: auth.user.full_name, by_id: auth.user.id },
      });
    }
    return { settings: next };
  }

  return { list, thread, send, markRead, setAgentWhispers };
}
