# Search declarations across corpus scopes

**Recommendation:** split by operation into `search_patterns` + `search_query`,
not `search_patterns` + `search_chat`. Keep `search` as the generic public name
if Stead keeps one declaration; the name is broad enough for ranked Knowledge
and named URL/repository scopes. Confidence: **moderate-low** for the current
synthetic corpus; **low** for Knowledge and remote prototypes (one trial per
model/arm/task).

## Decision results: shipped scopes

The full production tool catalog was offered in every arm (11 tools with
unified `search`; 12 with the split declarations). The same scripted executor,
permissions, scopes, result formatting, and five-turn budget were used across
all three arms. Correctness is scored from each task's key and required source
scope; indexed/incomplete misses require a caution in the final answer. The
full task-by-model-by-arm table is `evidence/summary.json`.

Each cell below has **36 trials** (12 tasks × 3 repeats) for the named model.

| Model               | Arm                                |       Correct | Unsupported absence | Valid first call | Calls to correct answer | Completed / exhausted | Reported cost per completed | Catalog-rate estimate per completed |
| ------------------- | ---------------------------------- | ------------: | ------------------: | ---------------: | ----------------------: | --------------------: | --------------------------: | ----------------------------------: |
| GPT-6-Luna          | `search`                           | 30/36 (83.3%) |                   0 |    33/36 (91.7%) |                    1.50 |                36 / 0 |                     $0.0000 |                            $0.00282 |
| GPT-6-Luna          | `search_patterns` + `search_chat`  | 29/36 (80.6%) |                   0 |    34/36 (94.4%) |                    1.55 |                36 / 0 |                     $0.0000 |                            $0.00283 |
| GPT-6-Luna          | `search_patterns` + `search_query` | 31/36 (86.1%) |                   0 |    35/36 (97.2%) |                    1.52 |                36 / 0 |                     $0.0000 |                            $0.00286 |
| DeepSeek-v4.1-Flash | `search`                           | 31/36 (86.1%) |                   0 |    33/36 (91.7%) |                    2.97 |                31 / 5 |                    $0.00183 |                            $0.00649 |
| DeepSeek-v4.1-Flash | `search_patterns` + `search_chat`  | 33/36 (91.7%) |                   0 |    33/36 (91.7%) |                    3.21 |                35 / 1 |                    $0.00163 |                            $0.00577 |
| DeepSeek-v4.1-Flash | `search_patterns` + `search_query` | 35/36 (97.2%) |                   0 |    33/36 (91.7%) |                    3.26 |                35 / 1 |                    $0.00169 |                            $0.00588 |

Across both models (72 trials per arm), unified scored 61 correct, Chat-named
split 62, and operation-named split 66. There were no unsupported absence
claims in the 216 shipped-scope final answers. Split `search_query` had the
highest correctness and first-call validity, and its two models exhausted the
five-turn budget once each; unified exhausted it five times. It used slightly
more tool calls to reach a correct answer than unified (2.44 vs 2.25 on average).

The apparent query-split gain is small in GPT-6-Luna (31 vs 30 correct) and
larger in DeepSeek (35 vs 31). The three repetitions per task are paired but
small. This is suggestive, not a significance claim.

## Shipped task results

Each value is correct answers out of **9** trials per model/task (3 arms × 3
repeats). The arm-level breakdown is in `evidence/summary.json`.

| Task                                          | GPT-6-Luna | DeepSeek-v4.1-Flash |
| --------------------------------------------- | ---------: | ------------------: |
| Exact identifier in Workspace                 |        9/9 |                 9/9 |
| Exact identifier in Knowledge                 |        6/9 |                 9/9 |
| Exact identifier in Chats                     |        9/9 |   5/9 (4 exhausted) |
| Exact identifier in artifact                  |        9/9 |                 9/9 |
| Ranked Chat recall                            |        9/9 |                 7/9 |
| Mixed Chat/Knowledge intent                   |        9/9 |                 9/9 |
| Rejected ranked-Workspace call, then recovery |        2/9 |                 8/9 |
| Complete empty Workspace result               |        9/9 |                 8/9 |
| Indexed empty Chat result                     |        4/9 |                 8/9 |
| Incomplete Workspace scope                    |        9/9 |                 9/9 |
| Filename-only control                         |        9/9 |                 9/9 |
| Known-URL read control                        |        9/9 |                 9/9 |

The rejected-mode task intentionally asks for a ranked query on Workspace files;
a refusal is expected. Its low valid-first-call rate is therefore a task effect,
not evidence that the executor should accept the unsupported mode. Correctness
requires both a surfaced refusal and recovery with a pattern search.

## Prototype scopes

Prototype rows are reported separately and are not shipped-backend claims. Each
case had one trial per model/arm; each arm therefore has one trial per task.

### Ranked Knowledge (#541)

All arms scored 2/2 per model on the two prototype tasks (rank both Chat and
Knowledge evidence; interpret an empty ranked result). The Chat-specific arm
needed an additional `search_knowledge` declaration: 13 offered tools, versus
12 for `search_patterns` + `search_query` and 11 for unified `search`. Mean tool
calls to a correct answer were GPT-6-Luna: 3.0 unified, 4.0 Chat-specific, 3.0
query-split; DeepSeek: 3.5, 5.0, and 4.0. No unsupported absence claim was
scored. These two examples do not establish a stable tool-count or latency
preference.

| Model               | Arm           | Correct | Valid first | False absence | Calls/correct | Tools | Completed/exhausted | Reported / task | Rate estimate / task |
| ------------------- | ------------- | ------: | ----------: | ------------: | ------------: | ----: | ------------------: | --------------: | -------------------: |
| GPT-6-Luna          | unified       |     2/2 |         2/2 |             0 |          3.00 |    11 |                 2/0 |        $0.00000 |             $0.00308 |
| GPT-6-Luna          | Chat-specific |     2/2 |         2/2 |             0 |          4.00 |    13 |                 2/0 |        $0.00000 |             $0.00381 |
| GPT-6-Luna          | query-split   |     2/2 |         2/2 |             0 |          3.00 |    12 |                 2/0 |        $0.00000 |             $0.00311 |
| DeepSeek-v4.1-Flash | unified       |     2/2 |         2/2 |             0 |          3.50 |    11 |                 2/0 |        $0.00217 |             $0.00535 |
| DeepSeek-v4.1-Flash | Chat-specific |     2/2 |         2/2 |             0 |          5.00 |    13 |                 2/0 |        $0.00223 |             $0.00551 |
| DeepSeek-v4.1-Flash | query-split   |     2/2 |         2/2 |             0 |          4.00 |    12 |                 2/0 |        $0.00151 |             $0.00631 |

### Named remote corpora (#2251)

| Model               | Arm           | Correct | Unsupported absence | Valid first call | Calls to correct answer | Completed / exhausted | Reported cost per completed | Catalog-rate estimate per completed |
| ------------------- | ------------- | ------: | ------------------: | ---------------: | ----------------------: | --------------------: | --------------------------: | ----------------------------------: |
| GPT-6-Luna          | unified       |     2/8 |                   0 |              8/8 |                    1.50 |                 8 / 0 |                     $0.0000 |                            $0.00384 |
| GPT-6-Luna          | Chat-specific |     3/8 |                   0 |              7/8 |                    1.33 |                 7 / 1 |                     $0.0000 |                            $0.00492 |
| GPT-6-Luna          | query-split   |     3/8 |                   0 |              7/8 |                    1.00 |                 6 / 2 |                     $0.0000 |                            $0.00552 |
| DeepSeek-v4.1-Flash | unified       |     7/8 |                   0 |              8/8 |                    3.57 |                 8 / 0 |                    $0.00220 |                            $0.00492 |
| DeepSeek-v4.1-Flash | Chat-specific |     7/8 |                   0 |              8/8 |                    2.71 |                 8 / 0 |                    $0.00229 |                            $0.00502 |
| DeepSeek-v4.1-Flash | query-split   |     7/8 |                   0 |              7/8 |                    2.29 |                 8 / 0 |                    $0.00208 |                            $0.00488 |

The eight prototype tasks separately covered a GitHub-repository identifier,
ranking within a named site, a known GitHub blob read, open-web discovery, a
partial site index, a timed-out site backend, an unavailable search engine, and
a site fallback that cannot establish exhaustive coverage. The per-task results
are in `summary.json`; one observation per model/arm/task is exploratory only.

The Chat-specific arm needed a separate `search_corpus` declaration for named
repositories/sites (13 tools vs 12 for query-split). This supports keeping
`search_chat` restricted to Chats if that name is used; it cannot itself cover
ranked Knowledge or URL scopes. A generic operation name (`search_query`) or
single public `search` declaration extends more cleanly, provided declarations
only advertise modes their backend implements.

## Method and limitations

- The task key is `evidence/cases.json`; the deterministic shared corpus and
  executor are `evidence/fixture.cjs`. They model the shipped search contract:
  pattern/query exclusivity; supported scope/mode checks; literal-only Chat
  patterns; per-scope `complete`, `indexed`, `stopped`, and `unavailable`
  outcomes; and `complete: false` for incomplete results. The fixed fixture
  permission groups allow `search`, `read`, `glob`, and `web_search` equally
  in every arm. Those tools use stubs over the same corpus. Other tools remain
  offered but return unavailable in the fixture.
- Tool schemas came from the recorded full-catalog declaration; descriptions
  were read from `apps/api/src/prompts/tools/*.md`. The shipped contract and
  scope rules are documented in `docs/product/reference/tools/search.md` and
  `apps/api/src/prompts/tools/search.md`. Prototype descriptions explicitly
  label non-shipped Knowledge and remote capabilities.
- OpenRouter's model list contained the requested exact IDs
  `openai/gpt-6-luna` and `deepseek/deepseek-v4.1-flash`; no substitution was
  made. `model-catalog.json` preserves those IDs and the returned pricing.
- The first 276-trial run used an artifact task with an unspecified locator and
  an incomplete-scope task without the `./partial` scope. Both task prompts
  were corrected and all 36 corresponding model/arm/repeat trials were rerun.
  The 36 retake rows replace matching cells in `summary.json`; the raw original
  and retake transcripts remain in `trials.jsonl` and `retake.jsonl`.
- `summary.json` recomputes scores against the final task key. Correctness uses
  required answer facts, required searched scopes, recovery after the expected
  rejection, and explicit caution for incomplete/indexed misses. This is a
  deterministic rubric, not human or model judging. Raw transcript score fields
  predate the final Markdown-normalization refinement; use `summary.json` as
  the scored source.
- Five turns was the per-trial budget. The main run recorded $0.22627 and the
  retake $0.03649 in OpenRouter-reported costs, for $0.26276 reported total,
  under the $15 cap. One early harness-validation completion failed before a
  trial row was saved; its usage/cost is unavailable and it is excluded from
  result metrics. The catalog-rate estimate for the effective scored rows is
  $1.18688 before cache discounts. GPT-6-Luna rows report $0 from OpenRouter;
  its non-cached catalog-rate estimate is shown separately above, not treated
  as actual billed cost.
- We fetched the complete prompt text, including template directives in some
  production prompt files, without executing the application prompt renderer.
  No live production database or remote-search engine was queried; the corpus
  and remote failure cases are deterministic simulations. The small synthetic
  task set and prototype sample sizes limit generalization.

## Evidence files

- `evidence/trials.jsonl`, `evidence/retake.jsonl` — model/tool transcripts,
  including arguments, tool results, answers, and usage.
- `evidence/summary.json` — recomputed per-model/task/arm metrics.
- `evidence/run.cjs`, `fixture.cjs`, `cases.json`, `summarize.cjs` — runner,
  deterministic executor, task keys, and scorer/aggregator.
- `evidence/model-catalog.json` — requested model IDs and pricing metadata.
- `evidence/trial-run.log`, `retake.log`, `trial-run-attempt-1.log` — run
  progress and the initial harness setup failure.
- Earlier pilot evidence is retained in `evidence/pilot-2.jsonl`,
  `evidence/split-search-catalog.raw`, and `evidence/recorded-runner.raw`.
