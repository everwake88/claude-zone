import 'server-only';
import { randomInt, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Session } from './session';

// One-time passwords: 12 characters from an alphabet without look-alikes (no 0/O, 1/I/L), shown as
// three groups of four. About 59 bits: plenty for something that works once, within a day.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const OTP_HOURS = 24;
export function newOtp(): string {
  const c = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`;
}
// typed back with or without the dashes, spaces or lower case
export const normalizeOtp = (s: string) => s.toUpperCase().replace(/[\s-]+/g, '');
export const hashOtp = (otp: string) => bcrypt.hash(normalizeOtp(otp), 10);
// a password nobody knows, for an account that has only a one-time password so far
export const unusableHash = () => bcrypt.hash(randomBytes(32).toString('base64'), 10);

export const USERNAME = /^[a-z0-9][a-z0-9._@-]{2,39}$/;
export const PASSWORD_MIN = 10;

// Who may create or reset whose account: an admin, anyone's but their own; HR, other HR accounts.
export function canManage(actor: Session, target: { id: string; role: string }) {
  if (target.id === actor.uid) return false;
  return actor.role === 'admin' || target.role === 'hr';
}
export const canCreateRole = (actor: Session, role: string) => actor.role === 'admin' || role === 'hr';
