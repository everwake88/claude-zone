// only public web pages: never the server's own network
export function publicUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('That is not a valid link'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only http(s) links can be imported');
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === '0.0.0.0' || h.startsWith('[') ||
      /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) || /^\d+$/.test(h)) {
    throw new Error('That link points to a private address');
  }
  return u;
}

// a public name can still lead inside: look where it points before calling it
export async function checkHost(raw: string): Promise<void> {
  const { lookup } = await import('node:dns/promises'), { BlockList, isIPv6 } = await import('node:net');
  const inside = new BlockList();
  for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) inside.addSubnet(net, bits, 'ipv4');
  for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]] as const) inside.addSubnet(net, bits, 'ipv6');
  const found = await lookup(publicUrl(raw).hostname, { all: true }).catch(() => []);
  for (const { address } of found) if (inside.check(address, isIPv6(address) ? 'ipv6' : 'ipv4')) throw new Error('That link points to a private address');
}
