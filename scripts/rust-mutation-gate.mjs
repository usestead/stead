import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const threshold = 80;

/**
 * Score cargo-mutants `outcomes.json` files as one sharded run.
 *
 * A timeout counts as detected, as in the TypeScript gate, and a mutant that
 * does not compile counts for neither side. A change that holds no viable
 * mutant has nothing for a test to detect, so it has no score.
 */
export function scoreOutcomes(outcomes) {
  const counts = { caught: 0, timeout: 0, missed: 0, unviable: 0 };
  for (const outcome of outcomes)
    for (const status of Object.keys(counts)) {
      if (!Number.isInteger(outcome[status]))
        throw new Error(`Invalid cargo-mutants outcome: no ${status} count`);
      counts[status] += outcome[status];
    }
  const detected = counts.caught + counts.timeout;
  const valid = detected + counts.missed;
  return { counts, score: valid === 0 ? null : (detected / valid) * 100 };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { counts, score } = scoreOutcomes(
    process.argv.slice(2).map((file) => JSON.parse(readFileSync(file, "utf8"))),
  );
  if (score === null) console.log("the changed lines carry no viable mutant.");
  else {
    console.log(
      `mutation score ${score.toFixed(2)}% (threshold ${threshold}%)`,
      counts,
    );
    if (score < threshold) process.exitCode = 1;
  }
}
