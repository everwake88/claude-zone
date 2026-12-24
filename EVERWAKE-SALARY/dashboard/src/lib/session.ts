// The HR sign-in: a signed cookie (HS256) holding who signed in. Edge-safe (used by middleware).
//   pwv  the account's password version when they signed in: a later change or reset ends this sign-in
//   mc   signed in with a one-time password: they must choose their own before anything else
import { SignJWT, jwtVerify } from 'jose';

export const COOKIE = 'ew_salary_session';
export const MAX_AGE = 60 * 60 * 12;      // a working day
export const SET_PASSWORD_AGE = 60 * 30;  // a one-time sign-in lasts long enough to choose a password
export type Session = { uid: string; name: string; login: string; role: 'admin' | 'hr'; pwv: number; mc: boolean };

const key = () => {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET must be set to at least 32 characters');
  return new TextEncoder().encode(s);
};

export async function sign(s: Session): Promise<string> {
  return new SignJWT({ ...s }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt()
    .setExpirationTime(`${s.mc ? SET_PASSWORD_AGE : MAX_AGE}s`).sign(key());
}
export async function verify(token: string | undefined): Promise<Session | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key());
    return {
      uid: String(payload.uid), name: String(payload.name ?? ''), login: String(payload.login ?? ''),
      role: payload.role === 'admin' ? 'admin' : 'hr', pwv: Number(payload.pwv ?? -1), mc: payload.mc === true
    };
  } catch { return null; }
}
