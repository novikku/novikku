import { isBlockedHost } from '@/utils/network';

/** The eight groups of an IPv6 address, as the URL parser writes it. */
const groupsOf = (address: string): number[] => {
  const [head = '', tail] = address.split('::');
  const parse = (part: string) => (part ? part.split(':').map((group) => parseInt(group, 16)) : []);
  const [start, end] = [parse(head), parse(tail ?? '')];
  return [...start, ...Array(8 - start.length - end.length).fill(0), ...end];
};

const isPrivateV4 = (host: string) =>
  isBlockedHost(host) || /^(?:192\.0\.2|198\.51\.100|203\.0\.113)\./.test(host);

const isPrivateV6 = (address: string) => {
  const groups = groupsOf(address);
  const v4 = (at: number) =>
    isPrivateV4(
      [groups[at]! >> 8, groups[at]! & 255, groups[at + 1]! >> 8, groups[at + 1]! & 255].join('.'),
    );
  const zeros = (from: number, to: number) => groups.slice(from, to).every((group) => group === 0);
  // IPv4-compatible and IPv4-mapped, `::` and `::1` among them.
  if (zeros(0, 5) && (groups[5] === 0 || groups[5] === 0xffff)) return v4(6);
  // NAT64 and 6to4 lead to the IPv4 address inside.
  if (groups[0] === 0x64 && groups[1] === 0xff9b && zeros(2, 6)) return v4(6);
  if (groups[0] === 0x2002) return v4(1);
  // Teredo and documentation.
  if (groups[0] === 0x2001 && (groups[1] === 0 || groups[1] === 0xdb8)) return true;
  // Global unicast. Local, link-local, multicast and the rest are outside it.
  return (groups[0]! & 0xe000) !== 0x2000;
};

/**
 * Whether an address names a place on the device or its own network, or can't be read.
 * The rule of `src-tauri/src/novikku/public_address.rs` for what is written in a link;
 * what a name resolves to is only known where the request is made.
 */
export const isPrivateAddress = (url: string): boolean => {
  try {
    const { hostname } = new URL(url);
    if (hostname.startsWith('[')) return isPrivateV6(hostname.slice(1, -1));
    return isPrivateV4(hostname.replace(/\.+$/, ''));
  } catch {
    return true;
  }
};
