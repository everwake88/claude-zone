#!/usr/bin/env node
// The first HR admin, from your own machine (everyone after that is added in Settings → HR team,
// with a one-time password):
//   DATABASE_URL=postgres://… npm run create-user -- mona.ibrahim "Mona Ibrahim" admin
// The username can be an email. It asks for the password (at least 10 characters) without showing it.
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { createInterface } from 'node:readline';

const [login, name = '', role = 'admin'] = process.argv.slice(2);
if (!login || !process.env.DATABASE_URL) {
  console.error('usage: DATABASE_URL=… npm run create-user -- <username> "<name>" [admin|hr]');
  process.exit(1);
}
const ask = (q) => new Promise((res) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s); };
  rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); res(a); });
});
const password = process.env.HR_PASSWORD || await ask('Password: ');
if (password.length < 10) { console.error('The password needs at least 10 characters.'); process.exit(1); }
const ssl = process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: process.env.DATABASE_SSL !== 'no-verify' };
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl });
await db.connect();
const username = login.toLowerCase();
await db.query(`insert into salary.hr_users (username, email, name, role, password_hash) values ($1, $2, $3, $4, $5)
                on conflict (lower(username)) do update set name = excluded.name, role = excluded.role, password_hash = excluded.password_hash,
                  active = true, must_change_password = false, temp_hash = null, pw_version = salary.hr_users.pw_version + 1`,
  [username, username.includes('@') ? username : null, name, role === 'hr' ? 'hr' : 'admin', await bcrypt.hash(password, 10)]);
await db.end();
console.log(`${login} can sign in now (${role === 'hr' ? 'hr' : 'admin'}).`);
