import 'server-only';
import { Pool, types, type PoolClient, type QueryResultRow } from 'pg';

// a DATE column stays the text it is ("2026-10-01"): a JS Date would shift it by the time zone
types.setTypeParser(1082, (v) => v);
// bigint ids and counts, and money in numeric columns, fit a JS number here
types.setTypeParser(20, (v) => Number(v));
types.setTypeParser(1700, (v) => Number(v));

// One small pool per server instance (a Vercel function keeps it between requests).
const g = globalThis as unknown as { __travelPool?: Pool };
function makePool() {
  const ssl = process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: process.env.DATABASE_SSL !== 'no-verify' };
  const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl, max: 6, idleTimeoutMillis: 10_000 });
  // the database restarting, or a firewall dropping a quiet line, is reported on the connection itself: without a listener that is an
  // uncaught error. The pool drops the connection and the next click opens a new one; a query that was running still fails to its caller.
  const lost = (e: Error) => console.error('database connection lost:', e.message); p.on('error', lost); p.on('connect', (c) => c.on('error', () => {}));
  return p;
}
export const pool = g.__travelPool ?? (g.__travelPool = makePool());

export type Db = {
  q<T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<T[]>;
  one<T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<T | null>;
  /** the first column of the first row: for "select travel.something($1)" */
  val<T = unknown>(text: string, values?: unknown[]): Promise<T>;
};
function wrap(c: Pick<PoolClient, 'query'>): Db {
  return {
    async q<T extends QueryResultRow>(text: string, values: unknown[] = []) { return (await c.query<T>(text, values)).rows; },
    async one<T extends QueryResultRow>(text: string, values: unknown[] = []): Promise<T | null> { return (await c.query<T>(text, values)).rows[0] ?? null; },
    async val<T>(text: string, values: unknown[] = []) { const r = await c.query({ text, values, rowMode: 'array' }); return (r.rows[0]?.[0] ?? null) as T; }
  };
}
async function tx<T>(before: string[], values: unknown[][], fn: (d: Db) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    for (let i = 0; i < before.length; i++) await c.query(before[i], values[i]);
    const r = await fn(wrap(c));
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally { c.release(); }
}

/** Everything a signed-in page or action does: from here on Postgres itself hides every other agency's rows. */
export function forAgency<T>(agencyId: string, fn: (d: Db) => Promise<T>): Promise<T> {
  return tx(['set local role travel_app', `select set_config('travel.agency_id', $1, true)`], [[], [agencyId]], fn);
}
/** A page opened by a link: no agency at all, so only the functions made for public pages answer. */
export function forPublic<T>(fn: (d: Db) => Promise<T>): Promise<T> {
  return tx(['set local role travel_app', `select set_config('travel.agency_id', '', true)`], [[], []], fn);
}
/** The database's own user: sign-in, the engine's calls, the platform page. Never with a value from a page's address alone. */
export function asSystem<T>(fn: (d: Db) => Promise<T>): Promise<T> { return tx([], [], fn); }
