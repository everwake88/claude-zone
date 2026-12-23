// Ranges that belong to the inside of a network. No I/O, so it is unit-tested.
export function privateIp(ip: string): boolean {
  if (ip.includes(':')) { const x = ip.toLowerCase(); if (x.startsWith('::ffff:')) return privateIp(x.slice(7)); return x === '::1' || x === '::' || /^(fc|fd|fe8|fe9|fea|feb)/.test(x); }
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}
