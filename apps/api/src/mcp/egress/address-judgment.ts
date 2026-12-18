import { BlockList, isIP } from 'node:net';

import { canonicalAddress } from '../../web/egress';

/**
 * How admission treats one resolved address (design D5 of `add-mcp-oauth`).
 * `always_refused` holds for every source and every listed host.
 * `fixed_set` holds for every source except an exempt host.
 */
export type AddressClass = 'always_refused' | 'fixed_set' | 'public';

const METADATA_HOST_NAME = 'metadata.google.internal';

const ALWAYS_REFUSED_IPV4 = [
  '0.0.0.0',
  // AWS, GCP, Azure, Oracle metadata; ECS task metadata.
  '169.254.169.254',
  '169.254.170.2',
  '169.254.0.23',
  // Azure wire server.
  '168.63.129.16',
  // Alibaba metadata.
  '100.100.100.200',
] as const;

const ALWAYS_REFUSED_IPV6 = [
  '::',
  'fd00:ec2::254',
  'fd20:ce::254',
  'fd00:c1::a9fe:a9fe',
] as const;

/** Teredo obfuscates its embedded address and local-use NAT64 places it by prefix length, so no listed host may use either range. */
const ALWAYS_REFUSED_IPV6_RANGES = [
  ['2001::', 32],
  ['64:ff9b:1::', 48],
] as const;

const FIXED_SET_IPV4 = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const;

const FIXED_SET_IPV6 = [
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32],
] as const;

function listOf(
  addresses: ReadonlyArray<string>,
  family: 'ipv4' | 'ipv6',
  subnets: ReadonlyArray<readonly [string, number]>,
): BlockList {
  const list = new BlockList();

  for (const address of addresses) list.addAddress(address, family);

  for (const [network, prefix] of subnets) {
    list.addSubnet(network, prefix, family);
  }

  return list;
}

const ALWAYS_V4 = listOf(ALWAYS_REFUSED_IPV4, 'ipv4', []);

const ALWAYS_V6 = listOf(
  ALWAYS_REFUSED_IPV6,
  'ipv6',
  ALWAYS_REFUSED_IPV6_RANGES,
);

const FIXED_V4 = listOf([], 'ipv4', FIXED_SET_IPV4);

const FIXED_V6 = listOf([], 'ipv6', FIXED_SET_IPV6);

const STRICTNESS: Readonly<Record<AddressClass, number>> = {
  public: 0,
  fixed_set: 1,
  always_refused: 2,
};

function stricter(a: AddressClass, b: AddressClass): AddressClass {
  return STRICTNESS[a] >= STRICTNESS[b] ? a : b;
}

/** The eight 16-bit groups of a canonical IPv6 text. */
function ipv6Groups(text: string): Array<number> {
  const [head = '', tail] = text.split('::');
  const front = head === '' ? [] : head.split(':');
  const back = tail === undefined || tail === '' ? [] : tail.split(':');
  const gap = tail === undefined ? 0 : 8 - front.length - back.length;

  return [...front, ...Array<string>(gap).fill('0'), ...back].map((group) =>
    Number.parseInt(group, 16),
  );
}

function dotted(high: number, low: number): string {
  return [high >>> 8, high & 0xff, low >>> 8, low & 0xff].join('.');
}

/**
 * The IPv4 address that a compatible, NAT64, or 6to4 form embeds. The mapped
 * form never arrives here: `canonicalAddress` already rewrote it to dotted IPv4.
 */
function embeddedIpv4(groups: ReadonlyArray<number>): string | undefined {
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] =
    groups;

  if (g0 === 0x20_02) return dotted(g1, g2);

  if (g0 === 0x64 && g1 === 0xff_9b && g2 + g3 + g4 + g5 === 0) {
    return dotted(g6, g7);
  }

  const zeroPrefix = g0 + g1 + g2 + g3 + g4 === 0;

  if (zeroPrefix && g5 === 0) return dotted(g6, g7);

  return undefined;
}

function classifyIpv4(address: string): AddressClass {
  if (ALWAYS_V4.check(address, 'ipv4')) return 'always_refused';

  return FIXED_V4.check(address, 'ipv4') ? 'fixed_set' : 'public';
}

function classifyIpv6(text: string): AddressClass {
  if (ALWAYS_V6.check(text, 'ipv6')) return 'always_refused';

  const own: AddressClass = FIXED_V6.check(text, 'ipv6')
    ? 'fixed_set'
    : 'public';

  const embedded = embeddedIpv4(ipv6Groups(text));

  return embedded === undefined ? own : stricter(own, classifyIpv4(embedded));
}

/** Judges one resolved address, and the IPv4 address it embeds, if any. */
export function classifyAddress(address: string): AddressClass {
  const { text } = canonicalAddress(address);

  return isIP(text) === 4 ? classifyIpv4(text) : classifyIpv6(text);
}

/** The cloud metadata host name, refused before any lookup. */
export function isMetadataHostName(hostname: string): boolean {
  return hostname.toLowerCase().replace(/\.$/u, '') === METADATA_HOST_NAME;
}
