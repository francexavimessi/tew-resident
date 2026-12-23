import { isIPv6 } from 'node:net';

/** ::ffff:0:0/96, where IPv6 holds the IPv4 addresses. */
export const IPV4_MAPPED = 0xffff_0000_0000n;

/** The 128 bits of an IPv6 address, or null when it has a zone (`%eth0`). */
export function ipv6Bits(address: string): bigint | null {
  const url = `http://[${address}]`;
  if (!URL.canParse(url)) return null;
  // The URL parser writes every spelling the same way: hexadecimal groups, at most one `::`.
  const [head = '', tail] = new URL(url).hostname.slice(1, -1).split('::');
  const groups = (text: string) => (text === '' ? [] : text.split(':'));
  const start = groups(head);
  const end = groups(tail ?? '');
  const zeros = Array<string>(8 - start.length - end.length).fill('0');
  return [...start, ...zeros, ...end].reduce(
    (bits, group) => (bits << 16n) | BigInt(`0x${group}`),
    0n,
  );
}

/**
 * Who an address counts as in a rate limit. An IPv6 connection gets a whole /64 network, so all of
 * it is one; an IPv4 address is itself, also when written as IPv6 (`::ffff:203.0.113.1`).
 */
export function clientNetwork(address: string): string {
  const bits = isIPv6(address) ? ipv6Bits(address) : null;
  if (bits === null) return address;
  if (bits >> 32n === IPV4_MAPPED >> 32n) {
    return [24n, 16n, 8n, 0n].map((shift) => String((bits >> shift) & 0xffn)).join('.');
  }
  return `${(bits >> 64n).toString(16)}/64`;
}
