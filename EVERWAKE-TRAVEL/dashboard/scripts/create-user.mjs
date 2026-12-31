#!/usr/bin/env node
// The first account of an agency, or a new password for somebody, from your own machine
// (everyone after that is added on the Permissions page, with a one-time password):
//   DATABASE_URL=postgres://… npm run create-user -- layan "Layan Mostafa" --agency sahab --role owner
//   DATABASE_URL=postgres://… npm run create-user -- layan --reset
//   … --platform    also lets them open Platform, where Everwake adds agencies
// It asks for the password (at least 10 characters) without showing it.
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2); const flag = (n) => { const i = args.indexOf(`--${n}`); return i < 0 ? null : args.splice(i, args[i + 1] && !args[i + 1].startsWith('--') ? 2 : 1)[1] ?? true; };
const agency = flag('agency'), role = flag('role') ?? 'owner', platform = flag('platform'), reset = flag('reset'); const [login, name = ''] = args;
if (!login || !process.env.DATABASE_URL || (!reset && !agency && !platform)) { console.error('usage: DATABASE_URL=… npm run create-user -- <username> "<name>" --agency <slug> [--role owner|manager|sales|operations|finance|viewer] [--platform]\n       DATABASE_URL=… npm run create-user -- <username> --reset'); process.exit(1); }
const ask = (q) => new Promise((res) => { const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true }); rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s); }; rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); res(a); }); });
const password = process.env.NEW_PASSWORD || await ask('Password: ');
if (password.length < 10) { console.error('The password needs at least 10 characters.'); process.exit(1); }
const ssl = process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: process.env.DATABASE_SSL !== 'no-verify' };
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl }); await db.connect();
const username = login.toLowerCase(), hash = await bcrypt.hash(password, 10);
try {
  if (reset) {
    const r = await db.query('update travel.users set password_hash = $2, active = true, must_change_password = false, temp_hash = null, pw_version = pw_version + 1 where lower(username) = $1 returning id', [username, hash]);
    if (!r.rowCount) throw new Error(`no account named ${username}`);
    if (platform) await db.query('update travel.users set is_platform_admin = true where id = $1', [r.rows[0].id]);
  } else {
    const a = agency ? (await db.query('select id from travel.agencies where slug = $1', [agency])).rows[0] : null; if (agency && !a) throw new Error(`no agency with the short name ${agency}`);
    const u = await db.query(`insert into travel.users (username, name, password_hash, is_platform_admin) values ($1, $2, $3, $4) on conflict (lower(username)) do update set name = coalesce(nullif(excluded.name, ''), travel.users.name), password_hash = excluded.password_hash, active = true, must_change_password = false, temp_hash = null, pw_version = travel.users.pw_version + 1, is_platform_admin = travel.users.is_platform_admin or excluded.is_platform_admin returning id`, [username, name, hash, !!platform]);
    if (a) await db.query('insert into travel.agency_members (agency_id, user_id, role) values ($1, $2, $3) on conflict (agency_id, user_id) do update set role = excluded.role, active = true', [a.id, u.rows[0].id, role]);
  }
  console.log(`${username} can sign in now.`);
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { await db.end(); }
