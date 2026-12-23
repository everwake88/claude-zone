// A gentle brake on the pages anyone can open. Each server keeps its own count: enough to stop a loop, not a substitute for a firewall.
const seen = new Map<string, number[]>();
export function allow(key: string, max: number, seconds: number, now = Date.now()): boolean {
  const from = now - seconds * 1000; const t = (seen.get(key) ?? []).filter((x) => x > from);
  if (t.length >= max) { seen.set(key, t); return false; }
  t.push(now); seen.set(key, t); if (seen.size > 5000) for (const [k, v] of seen) if (!v.length || v[v.length - 1] < now - 3_600_000) seen.delete(k);
  return true;
}
/** the visitor's address as the last proxy in front of us wrote it: the first entries can be made up by the visitor */
export const ipOf = (h: Headers) => h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',').at(-1)?.trim() ?? 'local';
