// Accounts: working hours, the account history and the developer key.
//
// Working hours ("shifts") are set per person by the developer:
//   { "days": { "sat": ["09:00", "17:00"], "sun": ["21:00", "05:00"] } }
// A day that is missing is a day off. An end at or before the start runs past
// midnight into the next day. No shift at all = "not set": nothing is flagged.
//
// The developer key: the developer chooses a 16-digit code. It unlocks an RSA
// key pair. One-time passwords are sealed with the public half when they are
// issued, so only someone holding the code can read them back. The code itself
// is stored as a scrypt hash, like any password. The passwords people choose
// for themselves are never sealed: only their hash exists.
import {
  generateKeyPair, createPrivateKey, publicEncrypt, privateDecrypt, constants, scrypt, randomBytes,
} from 'node:crypto';
import { promisify } from 'node:util';
import { hashPassword, verifyPassword, generatePassword } from './auth.js';
import { badRequest } from './errors.js';

const genKeyPair = promisify(generateKeyPair);
const scryptAsync = promisify(scrypt);

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

// ---------------------------------------------------------------- shifts

const minutes = (hhmm) => {
  const m = TIME.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

// Cleans what the developer typed; null clears the shift.
export function normalizeShift(input) {
  if (input == null || input === '') return null;
  const days = input.days ?? input;
  if (typeof days !== 'object' || Array.isArray(days)) throw badRequest('Working hours must list days.');
  const out = {};
  for (const [key, win] of Object.entries(days)) {
    const day = String(key).toLowerCase().slice(0, 3);
    if (!DAYS.includes(day)) throw badRequest(`"${key}" is not a day.`);
    if (win == null || win === false) continue;
    const [from, to] = Array.isArray(win) ? win : [win.from, win.to];
    if (minutes(String(from)) == null || minutes(String(to)) == null) {
      throw badRequest(`Hours for ${day} must look like 09:00 and 17:00.`);
    }
    if (from === to) throw badRequest(`The start and end on ${day} are the same.`);
    out[day] = [String(from), String(to)];
  }
  return Object.keys(out).length ? { days: out } : null;
}

// The weekday and minute of the day at `at`, in time zone `tz`.
export function localTime(at, tz) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz || 'UTC', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(at));
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return { day: get('weekday').toLowerCase().slice(0, 3), minute: (Number(get('hour')) % 24) * 60 + Number(get('minute')) };
}

// true = outside this person's working hours, false = inside, null = no hours set.
export function isOffHours(shift, at, tz) {
  const days = shift?.days;
  if (!days || !Object.keys(days).length) return null;
  const { day, minute } = localTime(at, tz);
  const today = days[day];
  if (today) {
    const a = minutes(today[0]);
    const b = minutes(today[1]);
    if (b > a ? minute >= a && minute < b : minute >= a) return false;
  }
  const yesterday = days[DAYS[(DAYS.indexOf(day) + 6) % 7]];
  if (yesterday) {
    const a = minutes(yesterday[0]);
    const b = minutes(yesterday[1]);
    if (b <= a && minute < b) return false; // last night's shift is still running
  }
  return true;
}

// ---------------------------------------------------------------- one-time passwords

export const ONE_TIME_MS = 7 * 86400_000; // an unused one-time password stops working after a week

// A fresh one-time password for `userId`: it works for one sign-in, then the
// person chooses their own. Any "forgot password" request of theirs is answered.
export async function issueOneTimePassword(runner, userId, { actor = null, at }) {
  const password = generatePassword();
  const expiresAt = new Date(at.getTime() + ONE_TIME_MS);
  await runner.q(
    `UPDATE desk.users
        SET password_hash = $2, must_change_password = true, temp_issued_at = $3, temp_issued_by = $4,
            temp_expires_at = $5, temp_used_at = NULL, updated_at = now()
      WHERE id = $1`,
    [userId, await hashPassword(password), at, actor, expiresAt],
  );
  await runner.q(
    `UPDATE desk.password_requests SET status = 'issued', resolved_at = $2, resolved_by = $3
      WHERE user_id = $1 AND status = 'pending'`,
    [userId, at, actor],
  );
  return { password, expires_at: expiresAt };
}

// ---------------------------------------------------------------- history

// One line in the account history. `secret` (a one-time password) is sealed
// for the developer key when one is set; without a key it is not kept at all.
export async function logAuth(runner, e) {
  let secretEnc = null;
  const data = { ...(e.data || {}) };
  if (e.secret) {
    const key = await runner.one('SELECT public_key FROM desk.developer_key WHERE id = 1');
    if (key) secretEnc = seal(key.public_key, e.secret);
    data.secret_kept = !!key;
  }
  return runner.one(
    `INSERT INTO desk.auth_events
       (type, user_id, actor_id, username, created_at, ip, user_agent, off_hours, data, secret_enc)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [
      e.type, e.user ?? null, e.actor ?? null, e.username ? String(e.username).slice(0, 80) : null, e.at,
      e.ip ? String(e.ip).slice(0, 64) : null, e.userAgent ? String(e.userAgent).slice(0, 300) : null,
      e.offHours ?? null, data, secretEnc,
    ],
  );
}

// ---------------------------------------------------------------- developer key

export const KEY_FORMAT = /^\d{16}$/;
export const cleanKey = (v) => String(v ?? '').replace(/[\s-]/g, '');

async function passphrase(code, salt) {
  return (await scryptAsync(code, Buffer.from(salt, 'base64'), 32, { N: 16384, r: 8, p: 1 })).toString('hex');
}

const OAEP = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };

export function seal(publicKey, text) {
  return publicEncrypt({ key: publicKey, ...OAEP }, Buffer.from(String(text), 'utf8')).toString('base64');
}

// A brand-new key: hash of the code, and a key pair locked by it.
export async function newDeveloperKey(code) {
  const kdfSalt = randomBytes(16).toString('base64');
  const pass = await passphrase(code, kdfSalt);
  const { publicKey, privateKey } = await genKeyPair('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: pass },
  });
  return { key_hash: await hashPassword(code), kdf_salt: kdfSalt, public_key: publicKey, private_key_enc: privateKey };
}

// The same key pair (so everything sealed so far stays readable), locked by a new code.
export async function relockDeveloperKey(row, oldCode, newCode) {
  const key = createPrivateKey({ key: row.private_key_enc, format: 'pem', passphrase: await passphrase(oldCode, row.kdf_salt) });
  const kdfSalt = randomBytes(16).toString('base64');
  const pass = await passphrase(newCode, kdfSalt);
  return {
    key_hash: await hashPassword(newCode),
    kdf_salt: kdfSalt,
    public_key: row.public_key,
    private_key_enc: key.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: pass }),
  };
}

export const checkDeveloperKey = (row, code) => verifyPassword(code, row?.key_hash);

export async function unseal(row, code, sealed) {
  const key = createPrivateKey({ key: row.private_key_enc, format: 'pem', passphrase: await passphrase(code, row.kdf_salt) });
  return privateDecrypt({ key, ...OAEP }, Buffer.from(sealed, 'base64')).toString('utf8');
}
