## Why

The model has three content search tools with three contracts: `grep` for files, Knowledge, and skills; `knowledge_search` for a literal scan of Knowledge; and `search_conversations` for ranked search over earlier Chats. A question that spans Chats and Knowledge needs several calls, each tool reports failure differently, and stored tool results cannot be searched at all. Automatic recall ([map: the way to automatic recall on the context rail](https://github.com/usestead/stead/issues/2220)) needs one retrieval path over several scopes. This change replaces the three tools with one `search` tool.

Tracks [feat(tools): one search tool over files, Knowledge, Chats, and artifacts](https://github.com/usestead/stead/issues/2245) under [tracking: unified multi-scope search](https://github.com/usestead/stead/issues/2244). Decisions come from [map: the way to unified multi-scope search](https://github.com/usestead/stead/issues/1967).

## What Changes

- A new code-owned `read_only` tool, `search`, takes exactly one of `patterns` (pattern search) or `query` (query search) and up to 16 `scopes`. Scope families: host paths, `machine://`, `kb://`, `skill://`, `chat://`, and `artifact://`.
- A pattern search keeps the `grep` contract: RE2 or literal patterns, per-line matching, walk bounds, and a `complete` flag. A complete pattern search with no match proves absence over its range.
- A query search ranks corpus items by relevance and never claims completeness. Each scope reports `full`, `degraded`, or `unavailable`; a failed embedding call becomes `degraded` instead of a silent fallback.
- Results list corpus items (a file, a Chat, a Knowledge document, a skill file, an artifact), each with passages whose locators `read` accepts. Each scope reports its scope outcome.
- Features contribute search adapters through a new extension point. Each adapter declares its scope family and the modes it supports; a call whose mode a scope's adapter does not support fails before any adapter runs.
- `chat://` scopes accept literal pattern search and query search over Chat titles and visible user and assistant text. Regular-expression patterns on `chat://` fail.
- A `:D` date selector names a window of dates on `chat://` locators: `read("chat://:D2026-09")` lists the Chats active in September 2026, `read("chat://<id>:D…")` reads the in-range messages of one Chat, and `search` accepts the same windows as scopes.
- `artifact://` scopes accept pattern search over stored tool results. Lines whose findings `read` withholds give no passage.
- **BREAKING** `grep`, `knowledge_search`, and `search_conversations` are deleted. `read("chat://:D…")` replaces the `timeline` mode of `search_conversations`.
- **BREAKING** Operator configuration: `tools.search` replaces `tools.grep`, and `tools.permissions.search` replaces the `grep`, `knowledge_search`, and `search_conversations` groups. Startup fails on a leftover `tools.grep` block and names `tools.search`.

## Assumptions, confirmed with Leo

- One tool absorbs `grep`; both are offered until the last cutover deletes `grep`; the new core is `grep`'s executor generalized (grilling Q19-Q21, [resolution](https://github.com/usestead/stead/issues/2237#issuecomment-7468193223)).
- One mode per call; `objective` only in pattern search; adapters declare modes; mismatches fail the whole call; query search is never complete; adapters return order, never scores; the core merges and admits; scope failures are reported per scope; pattern search runs scopes in order, query search concurrently (grilling Q22-Q30, [resolution](https://github.com/usestead/stead/issues/2238#issuecomment-7468458621)).
- The `:D` selector forms, scopes, and the soft-period rule (grilling Q1, Q10-Q13, [resolution](https://github.com/usestead/stead/issues/2226#issuecomment-7468043029)).
- The name `search`, the terms pattern search, query search, and corpus item (grilling Q31-Q34, [resolution](https://github.com/usestead/stead/issues/2239#issuecomment-7468564507)).
- Scope families, `knowledge_search` deletion through a `kb://` adapter, `chat://` coverage, `glob` unchanged, five cutovers (grilling Q35-Q39, [resolution](https://github.com/usestead/stead/issues/1969#issuecomment-7468710625)).
- `search-tool` absorbs `grep-tool`; `tools.search` and `tools.permissions.search` replace the `grep` keys; `chat://` pattern search is literal only; notices appear once per result; one change includes the deletion of `grep` (grilling Q42-Q45, [decisions](https://github.com/usestead/stead/issues/2245#issuecomment-7469118478)).

Assumptions that follow from those decisions and were not asked separately:

- A query search needs explicit scopes; an omitted `scopes` keeps meaning the primary Workspace root, which supports pattern search only.
- A query search over `chat://` returns at most one passage per Chat and at most 50 Chats, as `search_conversations` selects passages today.
- `chat://<id>/<seq>` is not a scope; a scope names a corpus, and one message is not one.
- `:D` ranges include both named dates and use the instance timezone.

## Capabilities

### New Capabilities

- `search-tool`: the `search` tool, its input, modes, scope families, admission, result shape, scope outcomes, bounds, ranking, and artifact spill. It absorbs the requirements of `grep-tool`.

### Modified Capabilities

- `grep-tool`: every requirement removed; `search-tool` carries the behavior.
- `chat-search`: the `search_conversations` contract moves to the `chat://` search adapter; the timeline mode moves to `conversation-reads`.
- `knowledge-tools`: `knowledge_search` removed; Knowledge content search is `search` on `kb://`.
- `conversation-reads`: the `:D` date selector on `chat://` collection and Chat locators.
- `native-file-tools`: the `D` unit letter in selectors on `chat://` locators.
- `tool-artifacts`: `search` is the producer the requirements name; `artifact://` scopes.
- `walk-policy`, `tool-result-rendering`, `tool-call-permissions`, `instance-config`, `tool-calling`, `instruction-files`, `decision-models`, `rerank-models`, `remote-machines`, `prompt-imports`, `owner-chat-forks`, `provider-failures`, `run-steering`, `turn-actions`, `turn-replay`: each requirement that names `grep`, `knowledge_search`, or `search_conversations` now names `search` or its scopes. `tool-result-rendering` adds the scope-outcome line and the Chat title on a corpus item heading; `tool-calling` keeps stored observations of the retired tools; `instance-config` refuses `tools.grep` and retired prompt overrides.

Scenario headings that contain `grep` stay as written, because a MODIFIED block keeps each canonical scenario heading; their text now describes `search`.

Deliberately unchanged, with the reading under which each holds after this change:

- `tool-calling` "Attempt availability is disclosed against the preceding dispatched turn": its scenarios use `grep` and `search` only as example tool ids; the rules hold for any id.
- `tool-call-permissions` "Match submitted string values without serialization artifacts": "a `grep` scope prefix" reads as the `search` scope prefix, which "Search scopes are admitted per scope and corpus items per hit" defines.
- `instruction-files` "Entry, native file tools, and accepted turns are the only triggers": `knowledge_search` in its list of non-triggers names a deleted tool; a `search` call falls under "any other" call and triggers no load.
- `native-file-tools` "Knowledge locators resolve through trusted owner authority": its scenario reads a locator that `knowledge_search` returned; a `kb://` passage locator from `search` has the same form and the same rules.

The exact requirement list per capability is in each delta file. Finalize updates the Purpose of `chat-search` and `walk-policy`, which name the deleted tools, and deletes the emptied `grep-tool` spec.

## Impact

- API: new `apps/api/src/search/` core and feature, adapters contributed by the Machines, Knowledge, skills, Chats, and artifacts features; `apps/api/src/tools/grep*`, `knowledge/search/knowledge-tools.ts`, and `tools/search-conversations*` deleted; `packages/native-file-tools` grep modules generalized; locator selector parsing gains `D`.
- Configuration schema, defaults, and loader: `tools.search`; `tools.grep` refused.
- Packaged prompts: `search.md` replaces `grep.md`, `knowledge_search.md`, and `search_conversations.md`; `read.md` documents `:D`.
- Operator documentation: tool reference, permission examples, configuration reference.
- Web: owner transcript rendering of `search` tool parts replaces the `grep`, `knowledge_search`, and `search_conversations` renderers.

## Non-Goals

- Web corpora, code-search engines, and site-declared search endpoints (later features of the tracker).
- Automatic recall on the context rail; this change only keeps the search core callable by a future host caller.
- Runtime plugins (#1489); adapters register through the internal SDK.
- Query search over `kb://`, `projects://`, or Machine paths; they have no index.
- Regular-expression pattern search over `chat://`.
- Changes to `glob` behavior or to the web command palette search.

## Acceptance

- `search(patterns: ["TODO"], scopes: ["machine://devl/repo/src"])` returns the passages `grep` returns today for the same scope, with the same bounds and `complete` semantics.
- `search(patterns: ["Endesa"], literal: true, scopes: ["chat://", "kb://"])` returns Chat and Knowledge corpus items in one result, one Knowledge notice and one untrusted-history notice.
- `search(query: "electricity pricing", scopes: ["chat://:D2026-01..2026-06"])` returns ranked Chats active in that window; with the embedding provider down, the `chat://` scope outcome is `degraded`.
- `search(query: "x", scopes: ["machine://devl/repo"])` fails with `unsupported_mode` before any walk.
- `read("chat://:D2026-09")` lists the Chats active in September 2026 with in-range locators and counts.
- `grep`, `knowledge_search`, and `search_conversations` are absent from the tool catalog; a configuration with `tools.grep` fails startup and names `tools.search`.
