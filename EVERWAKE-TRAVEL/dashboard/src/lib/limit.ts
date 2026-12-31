// A gentle brake on the pages anyone can open. Each server keeps its own count: enough to stop a loop, not a substitute for a firewall.
// Whole neighbourhoods share one address on a mobile network, so a limit by address is always a high one.
const seen = new Map<string, { n: number; until: number }>();
export function allow(key: string, max: number, seconds: number, now = Date.now()): boolean {
  const x = seen.get(key);
  if (!x || x.until <= now) { if (seen.size > 5000) for (const [k, v] of seen) if (v.until <= now) seen.delete(k); seen.set(key, { n: 1, until: now + seconds * 1000 }); return max > 0; }
  if (x.n >= max) return false;
  x.n++; return true;
}
/** the visitor's address as the last proxy in front of us wrote it: the first entries can be made up by the visitor */
export const ipOf = (h: Headers) => h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',').at(-1)?.trim() ?? 'local';
