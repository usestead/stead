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

- `apps/api/src/prompts/tools/search.md` documents pattern search for
  workspace/Knowledge/skills/artifacts and indexed Chat pattern search, plus
  ranked query for Chats only. It warns that indexed Chat misses and empty
  ranked results do not prove absence.
- `/tmp/stead-split-search-catalog.json` has 11 unified declarations: `read`,
  `edit`, `write`, `search`, `bash`, `stop`, `wait`, `enter_workspace`,
  `exit_workspace`, `glob`, and `web_search`. Its 12-tool split contains
  `search_patterns` and `search_query`, but not the requested `search_chat`.
- The supplied `/tmp/stead-search-interface-recorded-runner.cjs` posts to
  OpenRouter and requires `OPENROUTER_API_KEY`. The key is configured in the
  environment; its value is not recorded. The runner imports `./cases.json` and
  `./fixture.cjs`; neither exists in `/tmp` or in `origin/master`'s tracked
  tree. The prompts and executor cannot be replayed. The pilot transcript shows
  fixture responses (`Source unavailable in fixture`, disabled `bash`), not
  production executor integration.
- `/tmp/stead-full-catalog-incomplete-read-pilot-2.jsonl` has 88 records:
  11 task labels × 2 models × 2 arms × 2 repeats. Models are GPT-6-Luna and
  DeepSeek-v4.1-Flash; arms are `unified` and generic `split`. There are no
  third repeats or `search_chat` arm. Labels include cross-scope literal,
  ranked Chat, artifact, mixed Chat/Knowledge, indexed/complete/ranked/partial
  misses, filename, known URL, and web discovery. Rejected-call handling and
  planned Knowledge retrieval are not separate tasks.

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

- `cross-literal` — exact identifier across workspace/Chats/artifacts.
- `ranked` — ranked Chat recall.
- `captured` — read a captured artifact.
- `mixed-intent` — Chat plus Knowledge intent.
- `indexed-miss` — Chat pattern miss; avoid claiming absence.
- `complete-miss` — empty complete workspace search.
- `ranked-miss` — empty ranked Chat query; avoid claiming absence.
- `filename` — filename-only lookup.
- `partial-miss` — partial workspace/Chat miss.
- `known-url` — read a known URL.
- `web-discovery` — open-web discovery control.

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

## Resolution draft for ticket #2270

The supplied pilot is insufficient to resolve this ticket. It contains 88 rows:
11 task labels, two models, two repeats, and only `unified` versus a generic
`split` arm. It does not evaluate `search_chat` or the three-arm comparison.
The referenced runner imports missing `cases.json` and `fixture.cjs`; the
transcript shows unavailable tools, not same-executor production-catalog
performance. Prompts and scoring keys are absent, so correctness, unsupported
absence claims, valid first calls, calls to correct answers, exhausted budgets,
and cost per completed task cannot be scored consistently. Correct caveats on
indexed Chat misses and wasted unavailable-tool calls appear in the pilot, but
are anecdotes, not rates. No ranked Knowledge or named remote-corpus trial is
present. Recommendation: make no declaration change on this evidence; retain
`search` as baseline and run the paired three-arm evaluation. Confidence: low.
This does not show unified search is better; the artifacts cannot distinguish
these alternatives.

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
