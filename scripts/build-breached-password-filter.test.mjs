import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  filterSize,
  loadCheckpoint,
  saveCheckpoint,
  TopEntries,
} from "./build-breached-password-filter.mjs";

const hex = (byte) => byte.toString(16).padStart(2, "0").repeat(20);
const kept = (top) =>
  [...top.entries()].map((hash) => Buffer.from(hash).toString("hex")).sort();

test("keeps the most frequent entries and breaks count ties by ascending hash", () => {
  const top = new TopEntries(3);
  for (const [byte, count] of [
    [0x10, 5],
    [0x20, 9],
    [0x30, 1],
    [0x40, 7],
    [0x05, 5],
    [0x50, 5],
  ]) {
    top.offer(hex(byte), count);
  }

  // Counts 9 and 7 win; of the three entries with count 5, the smallest hash stays.
  assert.deepEqual(kept(top), [hex(0x05), hex(0x20), hex(0x40)]);
  assert.equal(top.counts[0], 5);
});

test("yields the same entries whatever order the lines arrive in", () => {
  const lines = Array.from({ length: 40 }, (_, i) => [
    hex(i + 1),
    (i * 7) % 11,
  ]);
  const forward = new TopEntries(10);
  const backward = new TopEntries(10);
  for (const [hash, count] of lines) forward.offer(hash, count);
  for (const [hash, count] of lines.toReversed()) backward.offer(hash, count);

  assert.deepEqual(kept(forward), kept(backward));
});

test("a checkpoint round-trips the kept entries and the resume position", () => {
  const top = new TopEntries(4);
  for (const [byte, count] of [
    [0x01, 3],
    [0x02, 8],
    [0x03, 5],
  ]) {
    top.offer(hex(byte), count);
  }
  const file = path.join(
    mkdtempSync(path.join(tmpdir(), "bloom-")),
    "checkpoint",
  );

  saveCheckpoint(file, { top, nextRange: 20_000, snapshotDate: "2026-12-06" });
  const restored = new TopEntries(4);
  const state = loadCheckpoint(file, restored);

  assert.deepEqual(state, { nextRange: 20_000, snapshotDate: "2026-12-06" });
  assert.deepEqual(kept(restored), kept(top));
  assert.deepEqual(
    [...restored.counts.subarray(0, 3)],
    [...top.counts.subarray(0, 3)],
  );
});

test("sizes the filter for the entry count and false-positive rate", () => {
  assert.deepEqual(filterSize(1_000_000, 0.001), {
    bitCount: 14_377_588,
    hashCount: 10,
  });
});
