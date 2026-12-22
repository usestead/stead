import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { scoreOutcomes } from "./rust-mutation-gate.mjs";

const outcome = (counts) => ({
  caught: 0,
  timeout: 0,
  missed: 0,
  unviable: 0,
  ...counts,
});

function gate(t, ...outcomes) {
  const directory = mkdtempSync(path.join(tmpdir(), "rust-mutation-gate-"));
  t.after(() => rmSync(directory, { recursive: true }));
  const files = outcomes.map((each, index) => {
    const file = path.join(directory, `${index}.json`);
    writeFileSync(file, JSON.stringify(each));
    return file;
  });
  return spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, "rust-mutation-gate.mjs"), ...files],
    { encoding: "utf8" },
  );
}

test("shards are scored together, with timeouts detected and unviable left out", () => {
  assert.deepEqual(
    scoreOutcomes([
      outcome({ caught: 5, missed: 2 }),
      outcome({ caught: 2, timeout: 1, unviable: 9 }),
    ]),
    { counts: { caught: 7, timeout: 1, missed: 2, unviable: 9 }, score: 80 },
  );
});

test("a report without a count is rejected", () => {
  assert.throws(() => scoreOutcomes([{ caught: 1 }]), /no timeout count/u);
});

test("the gate passes at 80% and fails below it", (t) => {
  assert.equal(gate(t, outcome({ caught: 4, missed: 1 })).status, 0);
  assert.equal(gate(t, outcome({ caught: 79, missed: 21 })).status, 1);
});

test("a change with no viable mutant passes", (t) => {
  assert.equal(gate(t).status, 0);
  const unviable = gate(t, outcome({ unviable: 3 }));
  assert.equal(unviable.status, 0);
  assert.match(unviable.stdout, /no viable mutant/u);
});
