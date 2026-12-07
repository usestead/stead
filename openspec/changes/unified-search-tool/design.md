## Context

See proposal.md "Why". Inspected at `8e09bd5de8` (master, 2026-12-07).

- `grep` is one code-owned tool: entry `apps/api/src/tools/grep.ts:70-84`, scope table `tools/grep/grep-scopes.ts:88-122` (Knowledge, skill, Machine sources; other schemes refused at `:187-205`), admission `tools/grep/grep-admission.ts`, page assembly `tools/grep/grep-page.ts:530-555`, artifact layout `tools/grep/grep-artifact.ts`, file-run rerank `tools/grep/grep-rerank.ts`. Matching, limits, and model text live in `packages/native-file-tools/src/grep/` (`limits.ts:4-20`, `model-text.ts:532-568`). Machine scopes run on the daemon through `fs.grep`; `kb://` and `skill://` walk in process (`grep-ports.ts:42`, `knowledge-filesystem-search.ts`).
- `knowledge_search` (`knowledge/search/knowledge-tools.ts`) is a literal case-insensitive scan with a keyset cursor, already marked deprecated.
- `search_conversations` (`tools/search-conversations.ts`) embeds the query (`search/chat-search-query-embedder.ts:11-14`), ranks through `ChatsRepository.searchByOwner` (`chats/chats-repository.ts:393-415`, `chats/messages/chats-search-query.ts:54-91`, `retrieval/fusion.ts`), and hydrates canonical passages (`search/chat/`). Its timeline mode queries message timestamps without the projection.
- Artifacts are rows in `tool_artifacts` / `tool_artifact_parts` (`db/schema/tool-artifacts.ts`), read through `tools/artifacts/artifact-reader.ts` with 8,000-unit line pieces (`tools/artifacts/lines.ts:11`) and finding re-checks.
- The internal SDK has five extension points (`features/extension-point.ts:70`; `TOOL_POINT`, `LOCATOR_IDENTITY_POINT`, `LOCATOR_READER_POINT`, `PROMPT_SECTION_POINT`, `WEB_ADAPTER_POINT`), entered only through `apps/api/src/sdk.ts`; `.dependency-cruiser.cjs` enforces `core-imports-no-tool`.
- Selector grammar is shared in `packages/native-file-tools/src/path.ts:422-503,617-666`; `P` and `M` are reserved units, `M` is accepted only by the Chat index (`chats/chat-locator.ts`, `tools/chat-read/`).
- Permissions: `tools.permissions.grep` declares the array field `scopes` (`tools/permissions/declared-fields.ts:7-8`); configuration `tools.grep` lives in `instance-config/stead.config.schema.json:1199-1237` and `loader/tools.ts:106-175`.
- The instance timezone is the process `TZ` (`prompts/temporal-anchor.ts:41-63`).

## Goals / Non-Goals

Goals: one tool, one adapter point, one result shape; `grep` behavior preserved for walked scopes; the core callable without a model tool call. Non-goals are in proposal.md.

## Prior art

| System                                       | Shape                                                                  | Taken                                                  | Left                               |
| -------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------- |
| OMP `grep` / `find`                          | Patterns over files and internal URLs; a separate judged semantic tool | Internal-URL scopes, "not evidence of absence" wording | Two tools; judge-selected hits     |
| OpenClaw `memory_search` / `sessions_search` | Hybrid memory search; separate exact transcript search                 | Hybrid ranking over Chats                              | Corpus chosen by config, not scope |
| OMP #13204                                   | Search a corpus from stdin or artifacts                                | `artifact://` scopes                                   | Record splitting                   |
| Claude `recent_chats(before, after)`         | Date listing separate from query search                                | Query-less date listing                                | Structured date fields             |

The single tool with two modes and per-scope outcomes has no direct prior art; grilling Q19 records the choice.

## Decisions

### D1: A search feature owns the tool and a search adapter point

`apps/api/src/search/` becomes a feature that contributes `TOOL_POINT` (`search`) and defines `SEARCH_ADAPTER_POINT`. An adapter is plain data plus one function: `{ scheme, modes: ('regex' | 'literal' | 'query')[], execute(mode, scope, args, budget) }`, where `execute` returns ordered corpus items with passages and one scope outcome, never scores. The core resolves each scope through `LOCATOR_IDENTITY_POINT` to its scheme, checks modes before admission, admits, schedules, merges, ranks, renders, and spills. Alternatives: a closed `switch` over schemes (rejected: the core may not import tool features, and the recall map needs the same seam); one adapter per scope string pattern (rejected: schemes already have identities).

### D2: The core is the grep executor, generalized, behind a grep front end

Layer 1 moves `tools/grep/*` into `search/core/` without behavior change, and `grep` becomes a front end that calls the core with patterns-only input and renders passages back as file runs. `grep`'s spec scenarios stay its tests and so guard the core. Layer 5 deletes the front end. Alternative: a new implementation beside `grep` (rejected: two walk executors would drift).

### D3: Walked scopes keep their engines

The walked adapter covers host paths, `machine://`, `kb://`, and `skill://` with today's ports: the daemon `fs.grep` for Machines, the in-process Knowledge and skill walks. #1961 later swaps the Knowledge port to the daemon behind the same adapter.

### D4: The Chat adapter reuses chat search

Query search calls the existing embed, `searchByOwner`, and canonical hydration path with the query text, a `:D` window, and a 50-Chat depth; an embedding fallback sets the scope outcome to `degraded` instead of a silent log only. Literal pattern search selects candidate documents through the projection's `normalized_content` and `pg_trgm` index for each normalized literal, then verifies each candidate line in process against the original literal with the `ignoreCase` rule, and matches titles in process. Chats are processed newest activity first under the byte bound; the projection's startup coverage gate makes "no match" complete over covered messages. Regular expressions are refused at mode check (grilling Q44), because the projection cannot preselect RE2 safely.

### D5: The artifact adapter reads stored lines and re-checks findings

The adapter reads `tool_artifact_parts` through the artifact line splitter and runs RE2 per line. Before a line can match or appear as context, it applies the same finding re-check that `read` applies (`artifacts/findings.ts`), so a withheld finding never becomes a passage.

### D6: One result shape, rendered by the shared model text

`results` holds corpus items `{ locator, kind, title?, passages[] }`; `scopes` holds outcomes; `complete` exists only in pattern search. `native-file-tools/src/grep/model-text.ts` generalizes from file runs to corpus items, adds the title suffix, the scope-outcome lines, and the empty-query line, and renders each notice once. The artifact keeps the same Markdown layout, so `artifact://search-<n>` reads like today's `grep` artifacts.

### D7: Query results merge by reciprocal rank fusion

Each query adapter returns rank order; the core fuses several lists with RRF (`k = 60`, scope order breaks ties) and then applies the existing decision-model rerank only when the result overfills the inline part. With one Chat scope today, fusion is the identity; the code path exists because the recall host caller names several scopes.

### D8: Configuration and permissions move to `search` keys

`tools.search` replaces `tools.grep` with the same fields; the loader refuses `tools.grep` and retired prompt ids with a message naming `search`. `tools.permissions.search` declares the array field `scopes`; stale `grep`, `knowledge_search`, and `search_conversations` groups stay inert under exact-id matching, as `conversation_read` did. The portable example replaces two groups with one `search` group.

### D9: The `D` member parses in the shared selector grammar

`path.ts` adds `D` as a reserved unit with date forms; only the Chat locator reader applies it. The date listing reuses the timeline SQL of `search_conversations` (eligible message timestamps, owner identity in the statement) and returns shared Chat rows with first and last in-range locators and counts. A single-Chat date read filters the Chat index rows by timestamp.

### D10: Stored parts of retired tools keep their renderers

Existing Chats hold `grep`, `knowledge_search`, and `search_conversations` parts. Their text renderers stay registered as stored-part renderers without executors, so replay bytes do not change; the web keeps their part components. No migration rewrites stored parts.

## Risks / Trade-offs

- [Literal Chat search over large histories is slower than ranked search] → the byte bound and the call deadline stop it with `complete: false`; `:D` windows narrow it.
- [Two tools during layers 1-4 can confuse the model] → the `grep` description prefers `search`; an operator can drop `grep` from `tools.permissions`.
- [The proposal touches 22 capabilities] → most deltas are renames verified by `openspec validate --strict`; behavior changes are confined to `search-tool`, `chat-search`, `knowledge-tools`, `conversation-reads`, and `native-file-tools`.
- [Config breakage on upgrade] → startup fails with a message naming the replacement key, never silently.
- [Stored-part renderers outlive their tools] → they are pure functions over stored JSON, tested by replay fixtures.

## Migration Plan

1. Layers ship in order; each leaves `master` working.
2. Layer 2 changes configuration: operators rename `tools.grep` to `tools.search` and add a `search` permission group before they deploy it.
3. Each layer that changes a declaration follows "Search declaration cutover drains prior Runs": stop acceptance, drain, deploy matching API and worker binaries, resume.
4. Rollback restores the previous binaries after a drain; stored parts need no data change in either direction.
