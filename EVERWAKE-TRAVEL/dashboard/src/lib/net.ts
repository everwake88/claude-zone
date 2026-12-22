import 'server-only';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

// Addresses that an agency types in (their Odoo, their API, a picture link) are fetched by our server.
// None of them may point back inside: private ranges, the machine itself and cloud metadata are refused.
export function privateIp(ip: string): boolean {
  if (ip.includes(':')) { const x = ip.toLowerCase(); if (x.startsWith('::ffff:')) return privateIp(x.slice(7)); return x === '::1' || x === '::' || /^(fc|fd|fe8|fe9|fea|feb)/.test(x); }
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}
export async function assertPublicHost(host: string): Promise<void> {
  if (process.env.ALLOW_PRIVATE_HOSTS === '1') return;   // a self-hosted install talking to a system on the same network
  const h = host.replace(/^\[|\]$/g, ''); const ips = isIP(h) ? [h] : (await lookup(h, { all: true }).catch(() => { throw new Error(`${host} was not found`); })).map((x) => x.address);
  if (!ips.length || ips.some(privateIp)) throw new Error(`${host} is a private address and cannot be reached from here`);
}
export async function safeFetch(url: string, init: RequestInit = {}, timeoutMs = 20_000): Promise<Response> {
  let next = url;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(next); if (u.protocol !== 'https:' && !(u.protocol === 'http:' && process.env.ALLOW_PRIVATE_HOSTS === '1')) throw new Error('Only https addresses are allowed');
    await assertPublicHost(u.hostname);
    const r = await fetch(u, { ...init, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    const to = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
    if (!to) return r;
    const target = new URL(to, u); if (target.origin !== u.origin) init = { ...init, headers: undefined };   // a key never follows a redirect to another site
    next = target.toString();
  }
  throw new Error('Too many redirects');
}
export async function readCapped(r: Response, max: number): Promise<Buffer> {
  const parts: Uint8Array[] = []; let n = 0; const rd = r.body?.getReader(); if (!rd) return Buffer.alloc(0);
  for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > max) { await rd.cancel(); throw new Error('That file is too large'); } parts.push(value); }
  return Buffer.concat(parts);
}
