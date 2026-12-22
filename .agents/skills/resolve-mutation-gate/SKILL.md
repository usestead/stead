---
name: resolve-mutation-gate
description: This skill should be used when the mutation gate fails, when a pull request reports survived or uncovered mutants, when asked to "kill mutants", "resolve mutation testing", or "improve the mutation score". Covers reading the changed-lines report, killing mutants in clusters, and confirming a margin above the threshold, with the API measured on CI rather than locally.
metadata:
  version: "2.0.0"
  scope: "stead-mutation-gate"
---

# Resolve the mutation gate

CI mutates the lines a pull request changed and fails when the score over those mutants is below 80%. The score is `(Killed + Timeout) / (Killed + Timeout + Survived + NoCoverage)`; `CompileError`, `RuntimeError`, and `Ignored` mutants are left out. The implementation is `scripts/mutation-changed-lines.mjs`. Rust has its own tool and report; for the `Rust` job, read [Rust](#rust) in place of steps 1, 3 and 4.

The goal is a **margin**, not the threshold. A branch that measures 80.0% locally lands at 79.96% in CI once one more line or one flaky timeout moves. Finish with the margin below confirmed by a measurement.

## 1. Measure

Work from the JSON report, not the log. CI is where `apps/api` is measured: it splits the API mutants across six runners. On a workstation the same mutants take hours, because each static mutant runs every related test. One local run of 59 API mutants managed 6 in 29 minutes. Never run the `apps/api` gate or an unscoped API Stryker run locally.

- From CI: `gh run download <run-id> --pattern 'mutation-report-*' --dir <scratch>`.
- A fresh CI measurement is the pull request's next push. Without one, dispatch the workflow on the pushed branch: `gh workflow run mutation.yml --ref <branch> -f base=<base sha>`.
- `packages/config-interpolation` and `packages/runtime-safety` are small enough to measure locally: `node scripts/mutation-changed-lines.mjs run --workspace <workspace> --base <base>` writes `<workspace>/reports/mutation/mutation.json`.

`<base>` is `origin/<baseRefName>` after `git fetch`, where `gh pr view --json baseRefName` names the pull request's base. A bare branch name resolves to the local branch, which can be stale. A stack layer's base is its parent branch, not `origin/master`, and measuring against the wrong base measures a different set of lines.

CI gates each workspace on its own: `apps/api`, `packages/config-interpolation`, and `packages/runtime-safety`. `node scripts/mutation-changed-lines.mjs plan --base <base>` lists which of them the diff touches. Work through every touched workspace; the steps below say `apps/api`, but `--filter` and `--workspace` take any of them.

`node scripts/mutation-changed-lines.mjs gate <reports…>` re-scores downloaded reports without running Stryker. To count statuses, compute the margin, and list every undetected mutant, use Node: `jq` rejects real reports, whose embedded source can hold an invalid Unicode escape.

```bash
node -e '
const c = {}, u = [];
for (const f of process.argv.slice(1))
  for (const [p, r] of Object.entries(JSON.parse(require("fs").readFileSync(f, "utf8")).files))
    for (const m of r.mutants) {
      c[m.status] = (c[m.status] ?? 0) + 1;
      if (m.status === "Survived" || m.status === "NoCoverage")
        u.push(`${p}:${m.location.start.line} ${m.status} ${m.mutatorName} ${m.replacement ?? ""}`);
    }
const k = c.Killed ?? 0, v = k + (c.Timeout ?? 0) + (c.Survived ?? 0) + (c.NoCoverage ?? 0);
console.log(c, { killedOnly: (100 * k / v).toFixed(2), margin: k - Math.ceil(0.8 * v) });
console.log(u.sort().join("\n"));
' <reports…>
```

## 2. Cluster

Group the undetected mutants by **seam**: the function, guard, or branch they sit in. One line often carries several mutants (`ConditionalExpression`, `EqualityOperator`, `BooleanLiteral`, `BlockStatement`), and each counts separately. Killing one leaves its siblings alive. One behavioural test usually kills a whole cluster: a table of inputs on both sides of a boundary kills every comparison mutant on it.

Rank clusters by mutant count. Plan to kill every cluster that has a test to write. The arithmetic minimum is a floor, never the plan.

## 3. Write the tests, one cluster at a time

1. Run the unit file that covers the seam and confirm it is green before changing anything. A baseline failure is diagnosed first, so it is never mistaken for a kill.
2. Write the tests for the whole cluster. Put them in a unit file at the seam: the runner's vitest config excludes `src/**/*.integration.test.ts`, so behaviour only an integration test exercises reads as `NoCoverage`.
3. Assert observable behaviour: return values, thrown errors, recorded calls. A test that only checks nothing threw detects nothing.
4. Run that file with `pnpm exec vitest run --project unit <file>` until it is green.

Clusters in different test files are independent, so they can be written in parallel.

## 4. Verify the cluster

Prove each mutant **red** by hand: apply that one mutation, mark it `// todo`, run the unit file, and expect it to fail. Then restore the line, remove the marker, and confirm the file is green again before the next mutation. Apply one hand mutation at a time: two applied together mask each other, so a red run proves only that at least one was caught. This costs one unit-file run per mutant, so it is the verification loop for every workspace.

A red hand mutation proves a kill only for a runtime mutant. A static mutant sits in code that runs while the module loads: a top-level call, a module constant, an index built at import. A mutation there that throws turns the unit file red locally, yet Stryker can still report it `Survived`; on one branch, eleven such hand-verified kills all stayed `Survived` on CI. Count static mutants as unverified until CI measures them, and leave them out of the expected score.

A scoped Stryker run reproduces the gate's exact mutants. In the small workspaces it is cheap; run it for the whole set of clusters at once:

```bash
node scripts/mutation-changed-lines.mjs plan --base <base>
pnpm --filter <package> test:mutation --mutate "<range>,<range>"
```

Copy the ranges verbatim from the `plan` output, which lists the exact `file:start-end` ranges the gate mutates. Hand-typed line ranges select a different mutant set, because the gate merges hunks within three lines of each other.

In `apps/api`, add `--ignoreStatic`, run one Stryker process at a time, and only when the machine has the capacity. Static mutants then report as `Ignored` and stay unverified until CI measures them. The initial test run alone still takes about ten minutes.

A mutant still `Survived` gets another test, not a rerun.

## 5. Confirm the margin

The pull request passes this step when, in every touched workspace, the margin is at least 1:

`margin = Killed − ceil(0.8 × valid)`, where `valid` is the score's denominator.

The margin counts `Killed` only. A timeout can come back `Survived` on the next run, and the same commit has scored 79.41% and then 78.68% when two of them flipped. A margin of 1 keeps the gate green even if every `Timeout` flips and one more killed mutant moves. The gate prints a score that counts `Timeout` as detected, so read the margin from the Node command in step 1.

When equivalent or static mutants keep the margin below 1 after every killable mutant has a test, stop and report them. Changing the production code to reach them is the owner's decision.

Measure every touched workspace as step 1 says: `apps/api` on CI, the small workspaces locally or on CI.

The measurement must be of the final tree. Measure again after any change, including:

- a production-code edit, including a refactor that makes code testable, which adds changed lines and therefore mutants;
- a test edit, which can turn a killed mutant back into a survivor;
- a rebase or a base-branch update, which moves the merge base.

## Rules

- Keep production code and its behaviour as the branch intends. A `// Stryker disable` comment or an equivalent is metric gaming, and the repository bans it.
- Test through the path a real caller uses. Production code never changes to make it testable: no new `export`, parameter, or seam for a test. A mutant reachable only through such a change is reported, not killed.
- A mutant no input can distinguish is equivalent. Report it with the argument and count it against the margin, since the gate still counts it as undetected.
- Before finishing, `git diff` the production files to prove no `// todo` marker or hand mutation remains, and say so in the result.
- Report the final counts, the gate score, and the margin in mutants.

## Rust

The `Rust` job scores cargo-mutants reports: `caught` and `timeout` are detected, `missed` is not, and `unviable` is left out.

- Measure: download `mutation-report-Rust-*` from the run and read each shard's `missed.txt`. The log of one mutant, with its diff, is under `log/`. A fresh measurement is the next push or a `mutation.yml` dispatch, as above.
- Write the test where the behaviour is visible: a unit test in the crate, or an integration test under `apps/machine/tests`. Both count, because every mutant runs the whole workspace's tests. Doctests do not count: Nextest does not run them. Confirm the suite is green before the change, assert observable behaviour, and run the test with `cargo test --locked -p <package> <test name>` until it is green.
- Verify one mutant locally with `cargo mutants --workspace --in-place --baseline skip --timeout 180 --re '<file>:<line>:<column>:'`, taken from `missed.txt`, after the unmutated suite passes. It edits the working tree while it runs, and an interrupted run can leave a mutation behind: search for `changed by cargo-mutants` before you commit. Without cargo-mutants, apply the mutation by hand as step 4 describes.
- Steps 2 and 5 and the rules apply unchanged, with `missed` for `Survived` and `caught` for `Killed`. `#[mutants::skip]` and `exclude_re` are the banned equivalents of `// Stryker disable`.

## When the gate itself fails

- A Rust shard fails only when it measured nothing, never because of a survivor. Read its failed step first: the diff against the base, the tool installation, and the mutant listing all run before the tests. Fix a workspace test only when the `cargo nextest run` baseline is what failed.
- `spawnSync ... ENOBUFS` means the `--unified=0` diff exceeded a child process's stdout capture limit. The diff is large, not the mutants; raise that buffer in the script.
- `Mutation delta unavailable`, `fingerprint`, or `baseline` messages belong to the retired index-based gate. The current gate needs no stored index, so those messages mean an older revision of the script.
