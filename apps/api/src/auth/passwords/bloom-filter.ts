import { createHash } from 'node:crypto';

// Erasable TypeScript only: scripts/build-breached-password-filter.mjs imports
// this file through Node's type stripping, so the build and the API share one
// index function.

const MAGIC = 'STEADBF1';
const VERSION = 1;
export const HEADER_BYTES = 64;
const MAX_BIT_COUNT = 2 ** 31;
const MAX_HASH_COUNT = 64;

export type BloomHeader = {
  bitCount: number;
  hashCount: number;
  entryCount: number;
  snapshotDate: string;
};

export type BloomFilter = BloomHeader & { bits: Uint8Array };

/** SHA-1 of the password, as the Pwned Passwords corpus publishes it. */
export function passwordDigest(password: string): Buffer {
  return createHash('sha1').update(password, 'utf8').digest();
}

/** Kirsch–Mitzenmacher double hashing over the first 16 digest bytes. */
export function bitIndices(
  digest: Uint8Array,
  bitCount: number,
  hashCount: number,
): Array<number> {
  const view = new DataView(digest.buffer, digest.byteOffset, 16);
  const m = BigInt(bitCount);
  const h1 = view.getBigUint64(0) % m;
  const h2 = view.getBigUint64(8) % m;
  const indices: Array<number> = [];

  for (let i = 0n; i < BigInt(hashCount); i++) {
    indices.push(Number((h1 + i * h2) % m));
  }

  return indices;
}

export function createBloomFilter(header: BloomHeader): BloomFilter {
  return { ...header, bits: new Uint8Array(Math.ceil(header.bitCount / 8)) };
}

export function addDigest(filter: BloomFilter, digest: Uint8Array): void {
  for (const index of bitIndices(digest, filter.bitCount, filter.hashCount)) {
    filter.bits[index >>> 3] |= 1 << (index & 7);
  }
}

export function hasDigest(filter: BloomFilter, digest: Uint8Array): boolean {
  return bitIndices(digest, filter.bitCount, filter.hashCount).every(
    (index) => (filter.bits[index >>> 3] & (1 << (index & 7))) !== 0,
  );
}

export function serializeBloomFilter(filter: BloomFilter): Buffer {
  const header = Buffer.alloc(HEADER_BYTES);
  header.write(MAGIC, 0, 'ascii');
  header.writeUInt32BE(VERSION, 8);
  header.writeUInt32BE(filter.bitCount, 12);
  header.writeUInt32BE(filter.hashCount, 16);
  header.writeUInt32BE(filter.entryCount, 20);
  header.write(filter.snapshotDate, 24, 10, 'ascii');

  return Buffer.concat([header, filter.bits]);
}

export function parseBloomFilter(file: Buffer): BloomFilter {
  if (file.length < HEADER_BYTES) {
    throw new Error('header is truncated');
  }

  if (file.toString('ascii', 0, 8) !== MAGIC) {
    throw new Error('magic does not match');
  }

  if (file.readUInt32BE(8) !== VERSION) {
    throw new Error('version is not supported');
  }

  const bitCount = file.readUInt32BE(12);
  const hashCount = file.readUInt32BE(16);

  if (bitCount === 0 || hashCount === 0) {
    throw new Error('bit or hash count is zero');
  }

  if (bitCount > MAX_BIT_COUNT || hashCount > MAX_HASH_COUNT) {
    throw new Error('bit or hash count is out of range');
  }

  if (file.length !== HEADER_BYTES + Math.ceil(bitCount / 8)) {
    throw new Error('length does not match the bit count');
  }

  return {
    bitCount,
    hashCount,
    entryCount: file.readUInt32BE(20),
    snapshotDate: file.toString('ascii', 24, 34),
    bits: new Uint8Array(file.subarray(HEADER_BYTES)),
  };
}
