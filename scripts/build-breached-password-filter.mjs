#!/usr/bin/env node
// Builds apps/api/src/auth/passwords/breached-passwords.bloom from the
// Pwned Passwords range API, the source the official haveibeenpwned-downloader
// uses. Only a maintainer runs it; the API never calls Have I Been Pwned.
//
//   node scripts/build-breached-password-filter.mjs [--entries 1000000]
//     [--false-positive-rate 0.001] [--concurrency 48] [--prefixes 1048576]
//     [--out <path>]
//
// It keeps the most frequent entries, breaking count ties by ascending hash,
// so one corpus snapshot always yields the same file. Pwned Passwords data is
// CC BY 4.0 (https://haveibeenpwned.com/Passwords).
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import {
  addDigest,
  createBloomFilter,
  serializeBloomFilter,
} from "../apps/api/src/auth/passwords/bloom-filter.ts";

const RANGE_URL = "https://api.pwnedpasswords.com/range/";
const PREFIX_SPACE = 16 ** 5;

/** Bounded min-heap: the root is the entry the next better one replaces. */
export class TopEntries {
  constructor(capacity) {
    this.capacity = capacity;
    this.counts = [];
    this.hashes = [];
  }

  // a ranks below b: fewer occurrences, or the same count and a larger hash.
  below(i, j) {
    const { counts, hashes } = this;
    return (
      counts[i] < counts[j] ||
      (counts[i] === counts[j] && Buffer.compare(hashes[i], hashes[j]) > 0)
    );
  }

  swap(i, j) {
    [this.counts[i], this.counts[j]] = [this.counts[j], this.counts[i]];
    [this.hashes[i], this.hashes[j]] = [this.hashes[j], this.hashes[i]];
  }

  offer(hash, count) {
    const { counts, hashes } = this;

    if (counts.length < this.capacity) {
      counts.push(count);
      hashes.push(hash);
      for (let i = counts.length - 1; i > 0;) {
        const parent = (i - 1) >> 1;
        if (!this.below(i, parent)) break;
        this.swap(i, parent);
        i = parent;
      }
      return;
    }

    if (
      count < counts[0] ||
      (count === counts[0] && Buffer.compare(hash, hashes[0]) > 0)
    )
      return;

    counts[0] = count;
    hashes[0] = hash;
    for (let i = 0; ;) {
      const left = 2 * i + 1;
      const right = left + 1;
      let lowest = i;
      if (left < counts.length && this.below(left, lowest)) lowest = left;
      if (right < counts.length && this.below(right, lowest)) lowest = right;
      if (lowest === i) break;
      this.swap(i, lowest);
      i = lowest;
    }
  }
}

export function filterSize(entries, falsePositiveRate) {
  const bitCount = Math.ceil(
    (-entries * Math.log(falsePositiveRate)) / Math.LN2 ** 2,
  );
  return { bitCount, hashCount: Math.round((bitCount / entries) * Math.LN2) };
}

async function fetchRange(prefix) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(RANGE_URL + prefix);
      if (response.ok) return await response.text();
      throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      if (attempt === 8) throw new Error(`range ${prefix}: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
    }
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      entries: { type: "string", default: "1000000" },
      "false-positive-rate": { type: "string", default: "0.001" },
      concurrency: { type: "string", default: "48" },
      prefixes: { type: "string", default: String(PREFIX_SPACE) },
      out: {
        type: "string",
        default: "apps/api/src/auth/passwords/breached-passwords.bloom",
      },
    },
  });
  const entries = Number(values.entries);
  const prefixes = Number(values.prefixes);
  const top = new TopEntries(entries);
  const snapshotDate = new Date().toISOString().slice(0, 10);
  let next = 0;
  let done = 0;

  async function worker() {
    while (next < prefixes) {
      const prefix = (next++).toString(16).toUpperCase().padStart(5, "0");
      for (const line of (await fetchRange(prefix)).split("\n")) {
        const [suffix, count] = line.trim().split(":");
        if (!suffix || !count) continue;
        // Own allocation: a substring or a pooled Buffer would pin the response or a shared slab.
        const hash = Buffer.allocUnsafeSlow(20);
        hash.write(prefix + suffix, "hex");
        top.offer(hash, Number(count));
      }
      if (++done % 10000 === 0) {
        process.stderr.write(`${done}/${prefixes} ranges\n`);
      }
    }
  }

  await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));

  const filter = createBloomFilter({
    ...filterSize(entries, Number(values["false-positive-rate"])),
    entryCount: top.hashes.length,
    snapshotDate,
  });
  for (const hash of top.hashes) addDigest(filter, hash);

  const file = serializeBloomFilter(filter);
  writeFileSync(values.out, file);
  const minimumCount = top.counts[0];
  console.log(
    JSON.stringify({
      out: values.out,
      bytes: file.length,
      sha256: createHash("sha256").update(file).digest("hex"),
      bitCount: filter.bitCount,
      hashCount: filter.hashCount,
      entryCount: filter.entryCount,
      snapshotDate,
      minimumCount,
    }),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
