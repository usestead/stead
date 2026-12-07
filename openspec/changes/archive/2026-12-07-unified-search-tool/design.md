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

### D1: The search tool owns a search adapter point

`apps/api/src/tools/search/` holds the core and the `search` tool, inside `tools/`, so it can use `tools/permissions` and `tools/artifacts` under the dependency rules. (`apps/api/src/search/` is the chat projection module and stays as it is.) The tools feature contributes `TOOL_POINT` (`search`) and defines `SEARCH_ADAPTER_POINT`, exported through `sdk.ts`. An adapter is plain data plus one function: `{ scheme, modes: ('regex' | 'literal' | 'query')[], execute(mode, scope, args, budget) }`, where `execute` returns ordered corpus items with passages and one scope outcome, never scores. Each feature registers the adapter for the corpus it owns: the tools feature registers host paths, `machine://`, and `artifact://`; the Knowledge feature registers `kb://`; the skills feature registers `skill://`; the chats feature registers `chat://`. The core exports the walked-scope building blocks through `sdk.ts` and imports no feature module. The core resolves each scope through `LOCATOR_IDENTITY_POINT`, checks modes before admission, admits, schedules, merges, ranks, renders, and spills. Alternatives: a closed `switch` over schemes (rejected: the core may not import the chats feature, and the recall map needs the same seam); one adapter per scope string pattern (rejected: schemes already have identities); the tools feature registering every walked scheme (rejected: the core then imports Knowledge and skills internals, and #1961 has no seam to swap).

### D2: The core is the grep executor, generalized, behind a grep front end

Layer 1 moves `tools/grep/*` into `tools/search/core/` without behavior change, and `grep` becomes a front end that calls the core with patterns-only input and renders passages back as file runs. `grep`'s spec scenarios stay its tests and guard the core. Before layer 5 deletes the front end, it moves those walk, bound, rank, and admission tests onto the `search` entry point. Alternative: a new implementation beside `grep` (rejected: two walk executors would drift).

### D3: Walked scopes keep their engines

The walked adapters cover host paths, `machine://`, `kb://`, and `skill://` with today's ports: the daemon `fs.grep` for Machines, the in-process Knowledge and skill walks. Each scheme's adapter lives in the feature that owns it and builds its scopes with the core's walked-scope building blocks. #1961 later swaps the Knowledge port to the daemon inside the Knowledge feature's adapter.

### D4: The Chat adapter reuses chat search

Query search calls the existing embed, `searchByOwner`, and canonical hydration path with the query text, a `:D` window, an optional single-Chat filter (a new parameter of `searchByOwner`), and a 50-Chat depth. An embedding fallback reason other than `no_model` sets the scope outcome to `degraded`. Literal pattern search selects candidate documents through the projection's `normalized_content` and `pg_trgm` index for each normalized literal, verifies each candidate line in process against the original literal with the `ignoreCase` rule, and matches titles in process; Chats are ordered newest activity first and capped at 50. The index cannot prove absence (chunks split long messages at any character, NFKC with lowercase is not substring-preserving, a running turn is not indexed yet), so the scope reports `indexed` and the result carries `complete: false`. Regular expressions are refused at mode check (grilling Q44).

### D5: The artifact adapter reads stored lines and re-checks findings

The adapter reads `tool_artifact_parts` through the artifact line splitter, joins the pieces of each source line for matching, and runs RE2 per source line; a passage covers every piece of a matched line. Before a line can match or appear as context, it applies the same finding re-check that `read` applies (`artifacts/findings.ts`), so a withheld finding never becomes a passage. A single-artifact scope that `read` refuses reports `not_found`, like a missing artifact.

### D6: One result shape, rendered by the shared model text

`results` holds corpus items `{ locator, kind, title?, passages[] }`; `scopes` holds outcomes; `complete` exists only in pattern search. `native-file-tools/src/grep/model-text.ts` generalizes from file runs to corpus items, adds the title suffix, the scope-outcome lines, and the empty-query line, and renders each notice once. The artifact keeps the same Markdown layout, so `artifact://search-<n>` reads like today's `grep` artifacts.

### D7: Query results merge by reciprocal rank fusion

Each query adapter returns rank order; the core fuses several lists with RRF (`k = 60`, scope order breaks ties) and then applies the existing decision-model rerank only when the result overfills the inline part. With one Chat scope today, fusion is the identity; the code path exists because the recall host caller names several scopes.

### D8: Configuration and permissions move to `search` keys

`tools.search` replaces `tools.grep` with the same fields; the loader refuses `tools.grep` and retired prompt ids with a message naming `search`. `tools.permissions.search` declares the array field `scopes`; stale `grep`, `knowledge_search`, and `search_conversations` groups stay inert under exact-id matching, as `conversation_read` did. The portable example replaces two groups with one `search` group.

### D9: The `D` member parses in the shared selector grammar

`path.ts` adds `D` as a reserved unit with date forms; only the Chat locator reader applies it, and Chat locators accept `D` with bare row members (collection) or `M` members (index). The date listing extends the timeline SQL of `search_conversations` (eligible message timestamps, owner identity checked in the statement, empty identity refused) with shared Chat row fields, row paging, and archived Chats. A single-Chat date read filters the Chat index rows by timestamp, and its continuation keeps the `D` member.

### D10: Stored parts of retired tools keep their renderers

Existing Chats hold `grep`, `knowledge_search`, and `search_conversations` parts. Today `model-text.ts` finds a text renderer only through the tool registry, so an unregistered tool with a text shape would replay as JSON and change bytes. The change adds a retired-renderer map that the rendering function consults when the registry has no entry; it holds the text renderer of each retired tool that had one, and no executor. A retired tool that rendered as JSON keeps its JSON rendering. The web keeps their part components. No migration rewrites stored parts. The `search_conversations` untrusted-history notice file stays, moved next to the `search` tool, and the `search` result uses it.

### D11: `search` needs no Machine

`search` is offered whenever `tools.permissions` does not deny it, like `knowledge_search` and `search_conversations` today. A host or `machine://` scope on a process without `machines.default` reports `unavailable` with reason `machine_unavailable`; Chat, Knowledge, skill, and artifact scopes still run.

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

## Revision history

- Round 1, two reviewers (spec consistency, feasibility): 46 findings, 3 P0, 18 P1, 25 P2. Fixed: literal `chat://` search reports `indexed` instead of a false `complete`; artifact matching joins line pieces; `search` needs no Machine; the core moves under `tools/search/`; retired tools keep a renderer map; the `search` scope projection, the tenant-boundary rule, and the own-data rule became MODIFIED blocks; date reads continue with `D` plus `M`; prompt ids and example groups retire in the layer that deletes each tool; tasks name scenarios and move the `grep` tests. Rejected: renaming "listing", which is an existing glossary term.
- Implementation feedback (Leo, layer 1): each feature registers the adapter for its own corpus. `kb://` moves to the Knowledge feature and `skill://` to the skills feature; the core imports no feature module.
