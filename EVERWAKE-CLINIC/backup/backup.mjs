// The clinic's data, somewhere other than Supabase. Runs on the clinic's own server.
//
//   node backup.mjs                 one backup now
//   node backup.mjs daily           one every night, for ever (what the container does)
//   node backup.mjs list            the backups there are
//   node backup.mjs check           fails when the newest one is more than 26 hours old
//   node backup.mjs restore <name>  puts one into a NEW, EMPTY Supabase project
//
// Needs, from the project that is backed up:
//   DATABASE_URL                 Supabase → Connect → Session pooler
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//   BACKUP_PASSWORD              at least 20 characters. Keep it somewhere else too: nobody can open
//                                a backup without it
//   BACKUP_DIR                   /backups unless said otherwise
// and for a restore, the same three of the new project: TO_DATABASE_URL, TO_SUPABASE_URL,
// TO_SUPABASE_SERVICE_ROLE_KEY.
//
// What is kept: every row of the app's tables, the staff accounts with their passwords (hashed, as
// Supabase holds them), the result PDFs, the logo and the photos. What isn't: the tables' shape
// and who may read what. Those come from supabase/migrations, so a restore gets them exactly.
import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, closeSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { PassThrough, Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const DIR = process.env.BACKUP_DIR ?? "/backups";
const NAME = /^\d{4}-\d{2}-\d{2}T\d{6}Z$/;
const DAYS = 14, MONTHS = 12;
const TABLES = ["public.*", "private.*", "auth.users", "auth.identities"];
const migrationsDir = process.env.MIGRATIONS_DIR ?? fileURLToPath(new URL("../supabase/migrations", import.meta.url));

class Stop extends Error {}
const need = (...names) => names.map((n) => {
  if (!process.env[n]) throw new Stop(`${n} is missing.`);
  return process.env[n];
});
const mb = (n) => `${(n / 1_048_576).toFixed(1)} MB`;

// ---------------------------------------------------------------- locked files
// "EWCLINIC", a salt, a nonce, the content, and a seal that shows any change to it (AES-256-GCM).
const MARK = Buffer.from("EWCLINIC"), HEAD = MARK.length + 16 + 12, SEAL = 16;
const keys = new Map();
function keyFor(salt) {
  const [password] = need("BACKUP_PASSWORD");
  if (password.length < 20) throw new Stop("BACKUP_PASSWORD is too short: 20 characters or more.");
  const id = salt.toString("hex");
  if (!keys.has(id)) keys.set(id, scryptSync(password, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }));
  return keys.get(id);
}
const salt = randomBytes(16);
async function lock(content, path) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", keyFor(salt), iv);
  const part = `${path}.part`;
  await pipeline(content, async function* (source) {
    yield Buffer.concat([MARK, salt, iv]);
    for await (const chunk of source) yield cipher.update(chunk);
    yield cipher.final();
    yield cipher.getAuthTag();
  }, createWriteStream(part, { mode: 0o600, flush: true }));
  renameSync(part, path);
}
/** Nothing read from here may be used before the end: only then is it known to be whole. */
function unlock(path) {
  const size = statSync(path).size, head = Buffer.alloc(HEAD), seal = Buffer.alloc(SEAL), f = openSync(path, "r");
  readSync(f, head, 0, HEAD, 0); readSync(f, seal, 0, SEAL, size - SEAL); closeSync(f);
  if (size < HEAD + SEAL || !head.subarray(0, 8).equals(MARK)) throw new Stop(`${path} is not one of these backups.`);
  const open = createDecipheriv("aes-256-gcm", keyFor(head.subarray(8, 24)), head.subarray(24));
  open.setAuthTag(seal);
  return Readable.from((async function* () {
    if (size > HEAD + SEAL) for await (const chunk of createReadStream(path, { start: HEAD, end: size - SEAL - 1 })) yield open.update(chunk);
    try { yield open.final(); } catch { throw new Stop(`${path} can't be opened: the password is another one, or the file is damaged.`); }
  })());
}

// ---------------------------------------------------------------- Postgres' own tools
function database(url) {
  const u = new URL(url), local = ["localhost", "127.0.0.1"].includes(u.hostname);
  // In the environment, not the command line, where every program on the machine could read it.
  return {
    PATH: process.env.PATH, PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: u.pathname.slice(1) || "postgres", PGSSLMODE: local ? "prefer" : "require", PGCONNECT_TIMEOUT: "20",
  };
}
function start(command, args, env = { PATH: process.env.PATH }) {
  const p = spawn(command, args, { env, stdio: ["pipe", "pipe", "pipe"] });
  let said = "";
  p.stderr.on("data", (d) => { said = (said + d).slice(-4000); });
  p.stdin.on("error", () => {}); // it stopped early; its exit says why
  const done = new Promise((ok, no) => {
    p.on("error", (e) => no(new Stop(e.code === "ENOENT" ? `${command} isn't installed.` : e.message)));
    p.on("close", (code) => (code ? no(new Stop(`${command} failed: ${said.trim() || code}`)) : ok()));
  });
  done.catch(() => {});
  return { ...p, stdin: p.stdin, stdout: p.stdout, done };
}
async function ask(env, sql) {
  const p = start("psql", ["-XAtq", "-v", "ON_ERROR_STOP=1", "-c", sql], env);
  p.stdin.end();
  let out = "";
  for await (const d of p.stdout.setEncoding("utf8")) out += d;
  await p.done;
  return out.trim();
}
/** Runs files and lines of SQL as one: all of it, or nothing. */
async function apply(env, steps) {
  const p = start("psql", ["-Xq", "-1", "-v", "ON_ERROR_STOP=1", ...steps.flatMap((s) => (s.file ? ["-f", s.file] : ["-c", s.sql]))], env);
  p.stdin.end(); p.stdout.resume();
  await p.done;
}
/** Reads a dump to its last row, and counts the rows of each table on the way. */
async function rowsIn(dump) {
  const p = start("pg_restore", ["--data-only", "-f", "-"]);
  const rows = {};
  let table = null;
  const feed = pipeline(dump, p.stdin).catch((e) => { if (e instanceof Stop) throw e; });
  feed.catch(() => p.stdout.destroy());
  for await (const line of createInterface({ input: p.stdout, crlfDelay: Infinity })) {
    if (table) { if (line === "\\.") table = null; else rows[table]++; continue; }
    const copy = line.match(/^COPY ([a-z_0-9]+\.[a-z_0-9]+) \(/);
    if (copy) { table = copy[1]; rows[table] = 0; }
  }
  await feed; await p.done;
  return rows;
}

// ---------------------------------------------------------------- the stored files
const storage = (url, key) => async (method, bucket, path, body, type) => {
  const at = `${url}/storage/v1/object/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`;
  for (let again = 0; ; again++) {
    const res = await fetch(at, {
      method, body, headers: { apikey: key, authorization: `Bearer ${key}`, ...(type && { "content-type": type, "x-upsert": "true", "cache-control": "max-age=31536000" }) },
      signal: AbortSignal.timeout(60_000),
    }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    const why = (await res.text()).slice(0, 200);
    if (method === "GET" && (res.status === 404 || /not.?found/i.test(why))) return null;
    if (again === 3 || (res.status >= 400 && res.status < 500 && res.status !== 429)) throw new Stop(`Storage said ${res.status} for ${bucket}/${path}: ${why}`);
    await new Promise((r) => setTimeout(r, 1000 * 2 ** again));
  }
};
/** A stored file never changes under the same name and time, so each is fetched once. */
const place = (f) => { const h = createHash("sha256").update(`${f.bucket}/${f.path}/${f.at}`).digest("hex"); return join(DIR, "files", h.slice(0, 2), h); };

// ---------------------------------------------------------------- backup
const all = () => (existsSync(DIR) ? readdirSync(DIR) : []).filter((f) => f.endsWith(".json") && NAME.test(f.slice(0, -5))).map((f) => f.slice(0, -5)).sort();
const about = (name) => JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8"));
const stale = () => { const last = all().at(-1); return !last || Date.now() - timeOf(last) > 26 * 3_600_000; };
const timeOf = (name) => Date.parse(name.replace(/T(\d\d)(\d\d)(\d\d)Z/, "T$1:$2:$3Z"));

async function backup() {
  const [db, url, key] = need("DATABASE_URL", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY");
  keyFor(salt);
  mkdirSync(join(DIR, "files"), { recursive: true, mode: 0o700 });
  const env = database(db), started = Date.now();
  const name = new Date().toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "");
  const path = join(DIR, `${name}.db`);
  const migrations = JSON.parse(await ask(env, "select coalesce(json_agg(version order by version), '[]') from supabase_migrations.schema_migrations"));

  // The rows first, the files after: a file added in between is one too many, never one too few.
  const dump = start("pg_dump", ["--format=custom", "--data-only", "--no-owner", "--no-privileges", ...TABLES.flatMap((t) => ["-t", t])], env);
  try {
    await lock(dump.stdout, path); await dump.done;
    const rows = await rowsIn(unlock(path)); // the backup as it is on the disk, not as it was sent
    if (!rows["public.clinics"] || rows["auth.users"] === undefined) throw new Stop("The backup has no clinic in it. Is DATABASE_URL the right project?");
    const files = JSON.parse(await ask(env, `select coalesce(json_agg(json_build_object('bucket', bucket_id, 'path', name, 'at', updated_at, 'type', metadata ->> 'mimetype') order by bucket_id, name), '[]') from storage.objects`));
    const get = storage(url, key), gone = new Set();
    let fetched = 0;
    for (const f of files) {
      const to = place(f);
      if (existsSync(to)) continue;
      const bytes = await get("GET", f.bucket, f.path);
      if (!bytes) { gone.add(f); continue; } // taken out since the list was made
      mkdirSync(join(to, ".."), { recursive: true, mode: 0o700 });
      await lock(Readable.from([bytes]), to);
      fetched++;
    }
    const kept = files.filter((f) => !gone.has(f));
    writeFileSync(join(DIR, `${name}.json.part`), JSON.stringify({ url, migrations, rows, files: kept }), { mode: 0o600, flush: true });
    renameSync(join(DIR, `${name}.json.part`), join(DIR, `${name}.json`)); // only now it counts
    const total = Object.values(rows).reduce((a, b) => a + b, 0);
    console.log(`${name}: ${total} rows (${mb(statSync(path).size)}) and ${kept.length} files, ${fetched} of them new, in ${Math.round((Date.now() - started) / 1000)} s.`);
  } catch (e) {
    for (const f of [`${path}.part`, path, join(DIR, `${name}.json.part`)]) rmSync(f, { force: true });
    throw e;
  }
  tidy();
}
/** Keeps the last 14, and the first of each month for a year. */
function tidy() {
  const names = all(), firsts = new Map();
  for (const n of names) if (!firsts.has(n.slice(0, 7))) firsts.set(n.slice(0, 7), n);
  const keep = new Set([...names.slice(-DAYS), ...[...firsts.values()].slice(-MONTHS)]);
  for (const n of names) if (!keep.has(n)) { rmSync(join(DIR, `${n}.json`)); rmSync(join(DIR, `${n}.db`), { force: true }); }
  const used = new Set([...keep].flatMap((n) => about(n).files.map(place)));
  for (const d of readdirSync(join(DIR, "files"))) for (const f of readdirSync(join(DIR, "files", d))) {
    if (/^[0-9a-f]{64}(\.part)?$/.test(f) && !used.has(join(DIR, "files", d, f))) rmSync(join(DIR, "files", d, f));
  }
}

/**
 * Every night, and again every half hour while it doesn't work. After a day of trying it stops itself:
 * the server starts it again, and that restart is what Coolify tells people about. It says nothing
 * about a container that is only unhealthy.
 */
async function daily() {
  console.log("A backup every night at 3:30, Cairo time.");
  for (;;) {
    let wait = 5;
    if (!all().some((n) => timeOf(n) >= lastNight())) await backup().catch((e) => { wait = 30; console.error(`${new Date().toISOString()} ${e.message} Trying again in half an hour.`); });
    if (process.uptime() > 86_400 && stale()) throw new Stop("No backup for more than a day. Stopping, so that somebody is told.");
    await new Promise((r) => setTimeout(r, wait * 60_000));
  }
}
/** Half past three in the morning in Cairo, whatever the clocks do. */
const lastNight = () => {
  const cairo = new Date(new Date().toLocaleString("en-US", { timeZone: "Africa/Cairo" })), due = new Date(cairo);
  due.setHours(3, 30, 0, 0);
  if (due > cairo) due.setDate(due.getDate() - 1);
  return Date.now() - (cairo - due);
};

// ---------------------------------------------------------------- restore
async function restore(name) {
  if (!name || !all().includes(name)) throw new Stop(`Which one? ${all().slice(-5).join(", ") || "There are none here."}`);
  const [db, to, key] = need("TO_DATABASE_URL", "TO_SUPABASE_URL", "TO_SUPABASE_SERVICE_ROLE_KEY");
  const env = database(db), b = about(name), url = to.replace(/\/+$/, "");
  if (Number(await ask(env, "select count(*) from pg_tables where schemaname in ('public', 'private')")) || Number(await ask(env, "select count(*) from auth.users"))) {
    throw new Stop("That project isn't empty. A backup only goes into a new one, so nothing can be overwritten. Nothing was changed.");
  }
  const migrations = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort().map((file) => ({ file: join(migrationsDir, file), version: file.split("_")[0], name: file.slice(file.indexOf("_") + 1, -4) }));
  const unknown = b.migrations.filter((v) => !migrations.some((m) => m.version === v));
  if (unknown.length) throw new Stop(`The backup is from a newer version of the app (${unknown.join(", ")} missing here). Nothing was changed.`);
  const missing = b.files.filter((f) => !existsSync(place(f)));
  if (missing.length) throw new Stop(`${missing.length} of its files are not in ${DIR}/files. Copy the whole folder. Nothing was changed.`);

  console.log("Checking that every file opens…");
  for (const path of [join(DIR, `${name}.db`), ...b.files.map(place)]) await pipeline(unlock(path), new PassThrough().resume()); // to the seal, before anything is touched

  const tmp = mkdtempSync(join(tmpdir(), "restore-"));
  try {
    const sql = join(tmp, "data.sql"), p = start("pg_restore", ["--data-only", "--no-owner", "--no-privileges", "-f", "-"]);
    await Promise.all([pipeline(unlock(join(DIR, `${name}.db`)), p.stdin), pipeline(p.stdout, createWriteStream(sql, { mode: 0o600 }))]);
    await p.done;

    const record = (m) => [{ file: m.file }, { sql: `insert into supabase_migrations.schema_migrations (version, name) values ('${m.version}', '${m.name}')` }];
    const text = (s) => `'${s.replaceAll("'", "''")}'`;
    console.log("Tables, permissions and rows…");
    await apply(env, [
      { sql: "create schema if not exists supabase_migrations" },
      { sql: "create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text)" },
      ...migrations.filter((m) => b.migrations.includes(m.version)).flatMap(record),
      // The rows as they were: no trigger may act on them again.
      { sql: "set session_replication_role = replica" }, { file: sql }, { sql: "set session_replication_role = origin" },
      { sql: "select pg_catalog.set_config('search_path', '\"$user\", public, extensions', false)" },
      ...migrations.filter((m) => !b.migrations.includes(m.version)).flatMap(record),
      // Pictures are kept with their whole address, which has the old project's name in it.
      { sql: `update public.clinics set logo_url = replace(logo_url, ${text(b.url)}, ${text(url)}) where logo_url is not null` },
      { sql: `update public.doctors set photo_url = replace(photo_url, ${text(b.url)}, ${text(url)}) where photo_url is not null` },
    ]);
    console.log(`${b.files.length} files…`);
    const put = storage(url, key);
    for (const f of b.files) {
      const parts = [];
      for await (const c of unlock(place(f))) parts.push(c);
      await put("POST", f.bucket, f.path, Buffer.concat(parts), f.type ?? "application/octet-stream")
        .catch((e) => { throw new Stop(`The rows are in, but the files stopped half way. ${e.message}\nStart again with another new project.`); });
    }
    const now = JSON.parse(await ask(env, `select json_object_agg(t, n) from (${Object.keys(b.rows).map((t) => `select '${t}' as t, count(*) as n from ${t}`).join(" union all ")}) x`));
    const wrong = Object.entries(b.rows).filter(([t, n]) => now[t] !== n);
    const stored = Number(await ask(env, "select count(*) from storage.objects"));
    if (wrong.length || stored !== b.files.length) throw new Stop(`Not everything arrived. ${wrong.map(([t, n]) => `${t}: ${now[t]} of ${n}`).join(", ")} Files: ${stored} of ${b.files.length}.`);
    await ask(env, "analyze").catch(() => {});
    await ask(env, "notify pgrst, 'reload schema'");
    console.log(`Everything is back: ${Object.values(b.rows).reduce((x, y) => x + y, 0)} rows in ${Object.keys(b.rows).length} tables and ${stored} files, as they were at ${name}.\nNow give Vercel and n8n the new project's address and keys (docs/SETUP.md).`);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// ----------------------------------------------------------------
const [what, name] = process.argv.slice(2);
try {
  if (!what) await backup();
  else if (what === "daily") await daily();
  else if (what === "restore") await restore(name);
  else if (what === "list") for (const n of all()) { const b = about(n); console.log(`${n}  ${mb(statSync(join(DIR, `${n}.db`)).size)}  ${b.rows["public.appointments"]} bookings, ${b.files.length} files`); }
  else if (what === "check") { const last = all().at(-1); if (stale()) throw new Stop(last ? `The last backup is from ${last}.` : "There is no backup yet."); console.log(`Fine: ${last}.`); }
  else throw new Stop("Use: node backup.mjs [daily | list | check | restore <name>]");
} catch (e) { console.error(e instanceof Stop ? e.message : e); process.exit(1); }
