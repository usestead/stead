# Search declaration evaluation: evidence review

**Status: incomplete; not decision-grade.** Confidence is low. No new model
trials were run. The supplied pilot has two repeats, one unified and one
undifferentiated `split` arm. It lacks the paired three-arm comparison and the
information needed to reconstruct and score its task prompts independently.

## Decision question

Compare shipped `search` against `search_patterns` + `search_chat` and
`search_patterns` + `search_query` in the same full production tool catalog.
Decide whether one tool or an operation split is preferable, and whether the
name remains appropriate as ranked Knowledge/URL scopes arrive.

## Observed repository and harness state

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

## Results against acceptance metrics

These are data-availability results, not estimates of model performance.
Each model/arm has two rows for each of the 11 labels below. None is
independently scoreable because the prompts and scoring key are missing.

- **GPT-6-Luna:** valid first call, correctness/unsupported absence, calls to a
  correct answer, and exhausted budgets are not independently scoreable. Some
  excerpts caveat indexed misses; others make repeated or unsupported workspace
  absence claims. Cost per task is not comparable: only a `cost` field remains,
  with no token/usage accounting, and some values are zero.
- **DeepSeek-v4.1-Flash:** the same metrics are not independently scoreable.
  The transcript includes overreaching attempts to use unavailable `read` and
  `bash` and mixed claims after incomplete results. Cost has the same limitation.

Pilot task labels and coverage (2 rows per model/arm each):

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

These are two transcript rows, not independent samples of a documented
protocol. They do not cover a distinct rejected-call task or the third arm.

## Scope status

- **Current shipped scopes:** pilot labels touch workspace literals, Chat
  ranking/patterns, artifacts, Knowledge intent, misses, filename lookup, and
  URL read/discovery. Missing prompts, expected answers, executor fixture, and
  scoring prevent accepting these as measured coverage.
- **Ranked Knowledge prototype (#541):** no controlled arm or recorded trial.
  The extra tools/calls required by the Chat-named alternative are unknown.
- **Named remote corpora (#2251):** no named-repository identifier, named-site
  ranking, GitHub blob, partial-index/timeout/unavailable-engine, or site-fallback
  trial. `web_search` and known-URL `read` are controls, not corpus-search
  backend trials.

## Recommendation

No evidence-backed choice between one and split declarations is possible.
Keep `search` as the control until the specified paired study runs; this is a
low-confidence process recommendation, not evidence that unified search wins.
`search` remains a semantically broad name if ranked Knowledge and URL-corpus
modes arrive. Compare scope-specific schemas and do not advertise modes without
backend support. Do not select `search_chat`: it was not tested.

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

## Evidence artifacts

- `apps/api/src/prompts/tools/search.md` — current shipped mode/scope contract.
- `evidence/pilot-2.jsonl` — supplied pilot transcript, copied byte-for-byte;
  SHA-256 `123fe37b225b9df687b0f2f0052db86aff78b8bf9c071ba8932c3053e639f23b`.
- `evidence/split-search-catalog.raw` — supplied declarations; SHA-256
  `1c7e76314f1f0a18b40dedc43cbe68ec4f93c21e033eee1726cd4f3dba3c8149`.
- `evidence/recorded-runner.raw` — supplied runner; SHA-256
  `9eb01841a6df1d24d44447b2db5baea5979778d226cb526995e46d60d62a6c00`.
- GitHub issue `usestead/stead#2270` — requested comparison and decision
  criteria; retrieved 2026-12-09.

The pilot transcript, catalog, and runner were scanned for common bearer/API-key
patterns; none were found. No new model requests were made; no credentials are
included.
