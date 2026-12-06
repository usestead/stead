#!/usr/bin/env node
// Builds apps/api/src/auth/passwords/breached-passwords.bloom from the
// Pwned Passwords range API, the source the official haveibeenpwned-downloader
// uses. Only a maintainer runs it; the API never calls Have I Been Pwned.
//
//   node scripts/build-breached-password-filter.mjs [--entries 1000000]
//     [--false-positive-rate 0.001] [--concurrency 48] [--prefixes 1048576]
//     [--checkpoint <path>] [--out <path>]
//
// It keeps the most frequent entries, breaking count ties by ascending hash,
// so one corpus snapshot always yields the same file. The full download takes
// hours, so progress is saved to the checkpoint after every batch of ranges
// and a rerun with the same checkpoint path resumes from it. Pwned Passwords
// data is CC BY 4.0 (https://haveibeenpwned.com/Passwords).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import {
  addDigest,
  createBloomFilter,
  serializeBloomFilter,
} from "../apps/api/src/auth/passwords/bloom-filter.ts";

const RANGE_URL = "https://api.pwnedpasswords.com/range/";
const PREFIX_SPACE = 16 ** 5;
const HASH_BYTES = 20;
const BATCH_RANGES = 10_000;
const MAX_BACKOFF_MS = 30_000;

/** Bounded min-heap over flat arrays: the root is the entry the next better
 *  one replaces. Flat storage keeps a million entries out of the GC's way. */
export class TopEntries {
  constructor(capacity) {
    this.capacity = capacity;
    this.size = 0;
    this.counts = new Float64Array(capacity);
    this.hashes = new Uint8Array(capacity * HASH_BYTES);
    this.scratch = new Uint8Array(HASH_BYTES);
  }

  compareHash(i, j) {
    const { hashes } = this;
    for (let k = 0; k < HASH_BYTES; k++) {
      const delta = hashes[i * HASH_BYTES + k] - hashes[j * HASH_BYTES + k];
      if (delta !== 0) return delta;
    }
    return 0;
  }

  // Entry i ranks below j: fewer occurrences, or the same count and a larger hash.
  below(i, j) {
    const { counts } = this;
    return (
      counts[i] < counts[j] ||
      (counts[i] === counts[j] && this.compareHash(i, j) > 0)
    );
  }

  swap(i, j) {
    const { counts, hashes, scratch } = this;
    [counts[i], counts[j]] = [counts[j], counts[i]];
    scratch.set(hashes.subarray(i * HASH_BYTES, (i + 1) * HASH_BYTES));
    hashes.copyWithin(i * HASH_BYTES, j * HASH_BYTES, (j + 1) * HASH_BYTES);
    hashes.set(scratch, j * HASH_BYTES);
  }

  /** Offers one corpus line; `hex` is the 40-character SHA-1. */
  offer(hex, count) {
    const { counts, hashes } = this;
    const full = this.size === this.capacity;
    // Most lines rank below the minimum: reject them before parsing the hash.
    if (full && count < counts[0]) return;

    const slot = full ? this.capacity : this.size;
    const bytes = Buffer.from(hex, "hex");
    if (full) {
      if (count === counts[0] && Buffer.compare(bytes, this.rootHash()) > 0) {
        return;
      }
      counts[0] = count;
      hashes.set(bytes, 0);
      this.siftDown(0);
      return;
    }

    counts[slot] = count;
    hashes.set(bytes, slot * HASH_BYTES);
    this.size++;
    for (let i = slot; i > 0;) {
      const parent = (i - 1) >> 1;
      if (!this.below(i, parent)) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  rootHash() {
    return this.hashes.subarray(0, HASH_BYTES);
  }

  siftDown(start) {
    for (let i = start; ;) {
      const left = 2 * i + 1;
      const right = left + 1;
      let lowest = i;
      if (left < this.size && this.below(left, lowest)) lowest = left;
      if (right < this.size && this.below(right, lowest)) lowest = right;
      if (lowest === i) return;
      this.swap(i, lowest);
      i = lowest;
    }
  }

  *entries() {
    for (let i = 0; i < this.size; i++) {
      yield this.hashes.subarray(i * HASH_BYTES, (i + 1) * HASH_BYTES);
    }
  }
}

export function filterSize(entries, falsePositiveRate) {
  const bitCount = Math.ceil(
    (-entries * Math.log(falsePositiveRate)) / Math.LN2 ** 2,
  );
  return { bitCount, hashCount: Math.round((bitCount / entries) * Math.LN2) };
}

/** Retries until the range arrives: a network change must not end a
 *  multi-hour run. Backoff doubles up to 30 seconds. */
async function fetchRange(prefix) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(RANGE_URL + prefix);
      if (response.ok) return await response.text();
      throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      const delay = Math.min(250 * 2 ** attempt, MAX_BACKOFF_MS);
      process.stderr.write(
        `range ${prefix} attempt ${attempt}: ${error.message}; retry in ${delay} ms\n`,
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

export function saveCheckpoint(path, state) {
  const { top, nextRange, snapshotDate } = state;
  const header = Buffer.from(
    JSON.stringify({ nextRange, snapshotDate, size: top.size }) + "\n",
  );
  const temporary = `${path}.tmp`;
  writeFileSync(
    temporary,
    Buffer.concat([
      header,
      Buffer.from(top.counts.buffer, 0, top.size * 8),
      Buffer.from(top.hashes.buffer, 0, top.size * HASH_BYTES),
    ]),
  );
  renameSync(temporary, path);
}

export function loadCheckpoint(path, top) {
  const file = readFileSync(path);
  const newline = file.indexOf(10);
  const { nextRange, snapshotDate, size } = JSON.parse(
    file.toString("utf8", 0, newline),
  );
  const countsStart = newline + 1;
  const hashesStart = countsStart + size * 8;
  top.size = size;
  top.counts.set(
    new Float64Array(
      file.buffer.slice(
        file.byteOffset + countsStart,
        file.byteOffset + hashesStart,
      ),
    ),
  );
  top.hashes.set(file.subarray(hashesStart, hashesStart + size * HASH_BYTES));
  return { nextRange, snapshotDate };
}

export async function main(args = process.argv.slice(2)) {
  const { values } = parseArgs({
    args,
    options: {
      entries: { type: "string", default: "1000000" },
      "false-positive-rate": { type: "string", default: "0.001" },
      concurrency: { type: "string", default: "48" },
      prefixes: { type: "string", default: String(PREFIX_SPACE) },
      checkpoint: { type: "string" },
      out: {
        type: "string",
        default: "apps/api/src/auth/passwords/breached-passwords.bloom",
      },
    },
  });
  const entries = Number(values.entries);
  const prefixes = Number(values.prefixes);
  const top = new TopEntries(entries);
  let snapshotDate = new Date().toISOString().slice(0, 10);
  let nextRange = 0;

  if (values.checkpoint && existsSync(values.checkpoint)) {
    ({ nextRange, snapshotDate } = loadCheckpoint(values.checkpoint, top));
    process.stderr.write(`resumed at ${nextRange}/${prefixes} ranges\n`);
  }

  while (nextRange < prefixes) {
    const batchEnd = Math.min(nextRange + BATCH_RANGES, prefixes);
    let next = nextRange;
    const worker = async () => {
      while (next < batchEnd) {
        const prefix = (next++).toString(16).toUpperCase().padStart(5, "0");
        for (const line of (await fetchRange(prefix)).split("\n")) {
          const separator = line.indexOf(":");
          if (separator !== 35) continue;
          top.offer(prefix + line.slice(0, 35), Number(line.slice(36)));
        }
      }
    };
    await Promise.all(
      Array.from({ length: Number(values.concurrency) }, worker),
    );
    nextRange = batchEnd;
    if (values.checkpoint) {
      saveCheckpoint(values.checkpoint, { top, nextRange, snapshotDate });
    }
    process.stderr.write(`${nextRange}/${prefixes} ranges\n`);
  }

  const filter = createBloomFilter({
    ...filterSize(entries, Number(values["false-positive-rate"])),
    entryCount: top.size,
    snapshotDate,
  });
  for (const hash of top.entries()) addDigest(filter, hash);

  const file = serializeBloomFilter(filter);
  writeFileSync(values.out, file);
  console.log(
    JSON.stringify({
      out: values.out,
      bytes: file.length,
      sha256: createHash("sha256").update(file).digest("hex"),
      bitCount: filter.bitCount,
      hashCount: filter.hashCount,
      entryCount: filter.entryCount,
      snapshotDate,
      minimumCount: top.counts[0],
    }),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
