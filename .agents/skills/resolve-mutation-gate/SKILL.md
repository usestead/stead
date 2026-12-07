---
name: resolve-mutation-gate
description: This skill should be used when the mutation gate fails, when a pull request reports survived or uncovered mutants, when asked to "kill mutants", "resolve mutation testing", or "improve the mutation score". Covers reading the changed-lines report, killing mutants in clusters, and confirming a margin above the threshold with scoped Stryker runs instead of repeated gate runs.
metadata:
  version: "2.0.0"
  scope: "stead-mutation-gate"
---

# Resolve the mutation gate

CI mutates the lines a pull request changed and fails when the score over those mutants is below 80%. The score is `(Killed + Timeout) / (Killed + Timeout + Survived + NoCoverage)`; `CompileError`, `RuntimeError`, and `Ignored` mutants are left out. The implementation is `scripts/mutation-changed-lines.mjs`.

The goal is a **margin**, not the threshold. A branch that measures 80.0% locally lands at 79.96% in CI once one more line or one flaky timeout moves. Finish with the margin below confirmed by a measurement.

## 1. Measure

Work from the JSON report, not the log.

- From CI: `gh run download <run-id> --pattern 'mutation-report-*' --dir <scratch>`.
- Locally: `node scripts/mutation-changed-lines.mjs run --workspace <workspace> --base <base>` writes `<workspace>/reports/mutation/mutation.json`. It takes 7-15 minutes for `apps/api`, and far longer on a shared machine; run it at most once here and once in step 5.

`<base>` is `origin/<baseRefName>` after `git fetch`, where `gh pr view --json baseRefName` names the pull request's base. A bare branch name resolves to the local branch, which can be stale. A stack layer's base is its parent branch, not `origin/master`, and measuring against the wrong base measures a different set of lines.

CI gates each workspace on its own: `apps/api`, `packages/config-interpolation`, and `packages/runtime-safety`. `node scripts/mutation-changed-lines.mjs plan --base <base>` lists which of them the diff touches. Work through every touched workspace; the steps below say `apps/api`, but `--filter` and `--workspace` take any of them.

Count statuses and list every undetected mutant with its file and line:

```bash
jq -s '[.[].files[].mutants[].status] | group_by(.) | map({(.[0]): length}) | add' <reports…>
jq -rs '.[].files | to_entries[] | .key as $f | .value.mutants[]
  | select(.status == "Survived" or .status == "NoCoverage")
  | "\($f):\(.location.start.line) \(.status) \(.mutatorName) \(.replacement // "")"' <reports…> | sort
```

`node scripts/mutation-changed-lines.mjs gate <reports…> --threshold 85` re-scores downloaded reports without running Stryker.

## 2. Cluster

Group the undetected mutants by **seam**: the function, guard, or branch they sit in. One line often carries several mutants (`ConditionalExpression`, `EqualityOperator`, `BooleanLiteral`, `BlockStatement`), and each counts separately. Killing one leaves its siblings alive. One behavioural test usually kills a whole cluster: a table of inputs on both sides of a boundary kills every comparison mutant on it.

Rank clusters by mutant count. Plan to kill every cluster that has a test to write. The arithmetic minimum is a floor, never the plan.

## 3. Write the tests, one cluster at a time

1. Run the unit file that covers the seam and confirm it is green before changing anything. A baseline failure is diagnosed first, so it is never mistaken for a kill.
2. Write the tests for the whole cluster. Put them in a unit file at the seam: the runner's vitest config excludes `src/**/*.integration.test.ts`, so behaviour only an integration test exercises reads as `NoCoverage`.
3. Assert observable behaviour: return values, thrown errors, recorded calls. A test that only checks nothing threw detects nothing.
4. Run that file with `pnpm exec vitest run --project unit <file>` until it is green.

Clusters in different test files are independent, so they can be written in parallel.

## 4. Verify the cluster with a scoped Stryker run

Stryker's own status per mutant is the proof that a test kills it. Run Stryker over only the cluster's files:

```bash
node scripts/mutation-changed-lines.mjs plan --base <base>
pnpm --filter api test:mutation --mutate "<range>,<range>"
```

Copy the ranges verbatim from the `plan` output, which lists the exact `file:start-end` ranges the gate mutates. Hand-typed line ranges select a different mutant set, because the gate merges hunks within three lines of each other. The scoped run takes minutes instead of the gate's quarter hour, and its report lists every mutant's new status.

A mutant still `Survived` gets another test, not a rerun. To check a single mutant faster while designing its test, apply that one mutation by hand, mark it `// todo`, run the unit file, and expect it to go **red**. Then restore the line, remove the marker, and confirm the file is green again before any Stryker run or the next mutation. Apply one hand mutation at a time: two applied together mask each other, so a red run proves only that at least one was caught.

## 5. Confirm the margin

The pull request passes this step when, over all its mutants:

- the score counting `Killed` only, leaving `Timeout` out, is at least 85%, and
- `Killed − ceil(0.8 × valid)` is at least 3, where `valid` is the score's denominator.

With fewer than about 20 mutants both bars can be out of reach. There, the bar is every mutant killed except the ones reported as equivalent, and the 80% gate must still pass. When equivalent mutants alone keep a small set below 80%, stop and report them: whether to change the production code is the owner's decision.

`Timeout` is excluded because a timeout on a local machine can come back `Survived` on a CI runner. Measure with one full run per touched workspace:

```bash
node scripts/mutation-changed-lines.mjs run --workspace apps/api --base <base>
```

That run prints the gate score, which counts `Timeout` as detected, so it cannot show the bars above. Compute both from the report:

```bash
jq -s '[.[].files[].mutants[].status] | {k: map(select(. == "Killed")) | length,
  v: map(select(. == "Killed" or . == "Timeout" or . == "Survived" or . == "NoCoverage")) | length}
  | {killed_only: (100 * .k / .v), margin: (.k - ((0.8 * .v) | ceil))}' <workspace>/reports/mutation/mutation.json
```

The measurement must be of the final tree. Measure again after any change, including:

- a production-code edit, including a refactor that makes code testable, which adds changed lines and therefore mutants;
- a test edit, which can turn a killed mutant back into a survivor;
- a rebase or a base-branch update, which moves the merge base.

## Rules

- Keep production code and its behaviour as the branch intends. A `// Stryker disable` comment or an equivalent is metric gaming, and the repository bans it.
- A mutant no input can distinguish is equivalent. Report it with the argument and count it against the margin, since the gate still counts it as undetected.
- Before finishing, `git diff` the production files to prove no `// todo` marker or hand mutation remains, and say so in the result.
- Report the final counts, the score with and without `Timeout`, and the margin in mutants.

## When the gate itself fails

- `spawnSync ... ENOBUFS` means the `--unified=0` diff exceeded a child process's stdout capture limit. The diff is large, not the mutants; raise that buffer in the script.
- `Mutation delta unavailable`, `fingerprint`, or `baseline` messages belong to the retired index-based gate. The current gate needs no stored index, so those messages mean an older revision of the script.
