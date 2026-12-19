import { describe, expect, it } from 'vitest';

import {
  classifyAddress,
  isMetadataHostName,
  type AddressClass,
} from './address-judgment';

type Row = readonly [address: string, expected: AddressClass];

/** One address inside and one just outside each range of design D5. */
const IPV4_FIXED_RANGES: ReadonlyArray<Row> = [
  ['0.0.0.1', 'fixed_set'],
  ['0.255.255.255', 'fixed_set'],
  ['1.0.0.0', 'public'],
  ['10.0.0.1', 'fixed_set'],
  ['10.255.255.255', 'fixed_set'],
  ['9.255.255.255', 'public'],
  ['11.0.0.0', 'public'],
  ['100.64.0.1', 'fixed_set'],
  ['100.127.255.255', 'fixed_set'],
  ['100.63.255.255', 'public'],
  ['100.128.0.0', 'public'],
  ['127.0.0.1', 'fixed_set'],
  ['127.255.255.255', 'fixed_set'],
  ['126.255.255.255', 'public'],
  ['128.0.0.0', 'public'],
  ['169.254.1.1', 'fixed_set'],
  ['169.253.255.255', 'public'],
  ['169.255.0.0', 'public'],
  ['172.16.0.1', 'fixed_set'],
  ['172.31.255.255', 'fixed_set'],
  ['172.15.255.255', 'public'],
  ['172.32.0.0', 'public'],
  ['192.0.0.1', 'fixed_set'],
  ['192.0.0.255', 'fixed_set'],
  ['192.0.1.0', 'public'],
  ['192.0.2.1', 'fixed_set'],
  ['192.0.3.0', 'public'],
  ['192.88.99.1', 'fixed_set'],
  ['192.88.100.0', 'public'],
  ['192.168.0.1', 'fixed_set'],
  ['192.168.255.255', 'fixed_set'],
  ['192.167.255.255', 'public'],
  ['192.169.0.0', 'public'],
  ['198.18.0.1', 'fixed_set'],
  ['198.19.255.255', 'fixed_set'],
  ['198.17.255.255', 'public'],
  ['198.20.0.0', 'public'],
  ['198.51.100.1', 'fixed_set'],
  ['198.51.101.0', 'public'],
  ['203.0.113.1', 'fixed_set'],
  ['203.0.114.0', 'public'],
  ['224.0.0.1', 'fixed_set'],
  ['239.255.255.255', 'fixed_set'],
  ['223.255.255.255', 'public'],
  ['240.0.0.1', 'fixed_set'],
  ['255.255.255.255', 'fixed_set'],
  ['8.8.8.8', 'public'],
  ['93.184.216.34', 'public'],
];

const IPV6_FIXED_RANGES: ReadonlyArray<Row> = [
  ['::1', 'fixed_set'],
  ['2::1', 'public'],
  ['fc00::1', 'fixed_set'],
  ['fdff:ffff::1', 'fixed_set'],
  ['fbff::1', 'public'],
  ['fe00::1', 'public'],
  ['fe80::1', 'fixed_set'],
  ['febf::1', 'fixed_set'],
  ['fec0::1', 'fixed_set'],
  ['feff::1', 'fixed_set'],
  ['ff00::1', 'fixed_set'],
  ['ff02::1', 'fixed_set'],
  ['2001:db8::1', 'fixed_set'],
  ['2001:db9::1', 'public'],
  ['2001:1::1', 'public'],
  ['64:ff9b:2::1', 'public'],
  ['2606:4700::1111', 'public'],
];

/** Forms that embed an IPv4 address are judged by the address they embed. */
const EMBEDDED_FORMS: ReadonlyArray<Row> = [
  ['::ffff:127.0.0.1', 'fixed_set'],
  ['::ffff:7f00:1', 'fixed_set'],
  ['::ffff:8.8.8.8', 'public'],
  ['::7f00:1', 'fixed_set'],
  ['::808:808', 'public'],
  ['64:ff9b::a00:1', 'fixed_set'],
  ['64:ff9b::808:808', 'public'],
  ['2002:7f00:1::1', 'fixed_set'],
  ['2002:a00:1::', 'fixed_set'],
  ['2002:808:808::1', 'public'],
  ['2002:c058:6301::1', 'fixed_set'],
];

/** Groups that look like an embedded form but break one of its conditions embed nothing. */
const NOT_EMBEDDED: ReadonlyArray<Row> = [
  ['2606:4700:1:2:3:4:5:6', 'public'],
  ['65:ff9b::a00:1', 'public'],
  ['64:ff9c::a00:1', 'public'],
  ['64:ff9b:0:1:1:0:a00:1', 'public'],
  ['64:ff9b::1:1:a00:1', 'public'],
  ['::1:1:0:a00:1', 'public'],
  ['::1:1:0:0:a00:1', 'public'],
  ['1:1::a00:1', 'public'],
  ['::1:a00:1', 'public'],
];

/** Refused for every source, even a listed host. */
const ALWAYS_REFUSED: ReadonlyArray<Row> = [
  ['2001::1', 'always_refused'],
  ['2001:0:ffff::1', 'always_refused'],
  ['2001:0:a9fe:a9fe::1', 'always_refused'],
  ['64:ff9b:1::1', 'always_refused'],
  ['64:ff9b:1::a9fe:a9fe', 'always_refused'],
  ['64:ff9b:1:ffff::1', 'always_refused'],
  ['0.0.0.0', 'always_refused'],
  ['::', 'always_refused'],
  ['169.254.169.254', 'always_refused'],
  ['169.254.170.2', 'always_refused'],
  ['169.254.0.23', 'always_refused'],
  ['168.63.129.16', 'always_refused'],
  ['100.100.100.200', 'always_refused'],
  ['fd00:ec2::254', 'always_refused'],
  ['fd20:ce::254', 'always_refused'],
  ['fd00:c1::a9fe:a9fe', 'always_refused'],
  ['::ffff:169.254.169.254', 'always_refused'],
  ['64:ff9b::a9fe:a9fe', 'always_refused'],
  ['2002:a9fe:a9fe::1', 'always_refused'],
  ['::a9fe:a9fe', 'always_refused'],
  ['64:ff9b::a83f:8110', 'always_refused'],
];

describe('MCP address classification', () => {
  it.each(IPV4_FIXED_RANGES)('judges IPv4 %s as %s', (address, expected) => {
    expect(classifyAddress(address)).toBe(expected);
  });

  it.each(IPV6_FIXED_RANGES)('judges IPv6 %s as %s', (address, expected) => {
    expect(classifyAddress(address)).toBe(expected);
  });

  it.each(EMBEDDED_FORMS)(
    'judges the embedded form %s as %s',
    (a, expected) => {
      expect(classifyAddress(a)).toBe(expected);
    },
  );

  it.each(NOT_EMBEDDED)('judges %s as %s', (address, expected) => {
    expect(classifyAddress(address)).toBe(expected);
  });

  it.each(ALWAYS_REFUSED)('judges %s as %s', (address, expected) => {
    expect(classifyAddress(address)).toBe(expected);
  });

  it('judges a zoned link-local address as its address', () => {
    expect(classifyAddress('fe80::1%eth0')).toBe('fixed_set');
  });

  it.each([
    ['metadata.google.internal', true],
    ['METADATA.GOOGLE.INTERNAL.', true],
    ['metadata.google.internal.evil.test', false],
    ['google.internal', false],
  ] as const)('judges the host name %s as metadata: %s', (name, expected) => {
    expect(isMetadataHostName(name)).toBe(expected);
  });
});
