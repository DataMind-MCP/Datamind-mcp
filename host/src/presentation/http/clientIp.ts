import { isIPv4, isIPv6 } from 'node:net';

/**
 * Normalise req.ip into a rate-limit key.
 *
 * IPv4-mapped IPv6 ("::ffff:1.2.3.4") collapses to IPv4, and native IPv6 is
 * bucketed by /64: a single customer usually owns a whole /64, so keying on
 * the full address would let an attacker rotate through 2^64 addresses.
 */
export function clientIpKey(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const address = ip.split('%')[0] ?? ip; // strip IPv6 zone id
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped?.[1] && isIPv4(mapped[1])) return mapped[1];
  if (isIPv4(address)) return address;
  if (!isIPv6(address)) return 'invalid';

  const [head = '', tail = ''] = address.split('::');
  const headParts = head ? head.split(':') : [];
  const compressed = address.includes('::');
  const tailParts = compressed && tail ? tail.split(':') : [];
  const groups = compressed
    ? [...headParts, ...Array<string>(Math.max(0, 8 - headParts.length - tailParts.length)).fill('0'), ...tailParts]
    : headParts;

  return `${groups
    .slice(0, 4)
    .map((group) => group.toLowerCase().padStart(4, '0'))
    .join(':')}::/64`;
}
