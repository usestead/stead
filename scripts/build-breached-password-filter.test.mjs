import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  filterSize,
  loadCheckpoint,
  main,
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

test("builds the filter from the range API, retries a failed range, and resumes from its checkpoint", async (t) => {
  const { readFileSync, existsSync } = await import("node:fs");
  const { hasDigest, parseBloomFilter } =
    await import("../apps/api/src/auth/passwords/bloom-filter.ts");
  // Each range returns one frequent and one rare suffix; range 00001 fails once.
  const suffix = (byte) => byte.repeat(35);
  const failures = new Set(["00001"]);
  const requested = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const prefix = String(url).slice(-5);
    requested.push(prefix);
    if (failures.delete(prefix)) throw new Error("network changed");
    return new Response(`${suffix("A")}:9000\r\n${suffix("B")}:3\r\n`);
  });
  t.mock.method(console, "log", () => {});
  t.mock.method(process.stderr, "write", () => true);
  const directory = mkdtempSync(path.join(tmpdir(), "bloom-build-"));
  const out = path.join(directory, "filter.bloom");
  const checkpoint = path.join(directory, "checkpoint");
  const args = ["--prefixes", "3", "--entries", "3", "--concurrency", "2"];

  await main([...args, "--checkpoint", checkpoint, "--out", out]);

  const filter = parseBloomFilter(readFileSync(out));
  assert.equal(filter.entryCount, 3);
  for (const prefix of ["00000", "00001", "00002"]) {
    assert.ok(hasDigest(filter, Buffer.from(prefix + suffix("A"), "hex")));
  }
  assert.equal(requested.filter((prefix) => prefix === "00001").length, 2);
  assert.ok(existsSync(checkpoint));

  // A rerun with the same checkpoint has nothing left to fetch.
  requested.length = 0;
  await main([...args, "--checkpoint", checkpoint, "--out", out]);
  assert.deepEqual(requested, []);
});
