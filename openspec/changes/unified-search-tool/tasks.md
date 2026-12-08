Tracks [feat(tools): one search tool over files, Knowledge, Chats, and artifacts](https://github.com/usestead/stead/issues/2245) under [tracking: unified multi-scope search](https://github.com/usestead/stead/issues/2244).

## Delivery graph

```text
master <- unified-search-tool/proposal
       <- unified-search-tool/core        (closes #2246)
       <- unified-search-tool/local       (closes #2247)
       <- unified-search-tool/chats       (closes #2248)
       <- unified-search-tool/artifacts   (closes #2249)
       <- unified-search-tool/retire-grep (closes #2250, #2245)
       <- unified-search-tool/finalize
```

| Layer         | Parent        | Ownership                                                                                                                                                                         | Estimate (authored lines)               |
| ------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `core`        | `proposal`    | Move the `grep` executor into `apps/api/src/tools/search/core`, add the search adapter point, and make `grep` a front end; no behavior change                                     | ~1,500 plus ~17,000 lines of pure moves |
| `local`       | `core`        | Register `search` with pattern search over walked scopes, the corpus-item result, scope outcomes, `tools.search`, the `search` group, the web part, and delete `knowledge_search` | ~3,500                                  |
| `chats`       | `local`       | Add the `chat://` adapter (literal and query), the `D` selector and date reads, and delete `search_conversations`                                                                 | ~4,000                                  |
| `artifacts`   | `chats`       | Add the `artifact://` adapter with whole-line matching and finding re-checks                                                                                                      | ~700                                    |
| `retire-grep` | `artifacts`   | Move the `grep` tests onto `search`, delete the `grep` front end, its prompt, configuration, and example group, and keep its stored-part renderer                                 | ~2,000                                  |
| `finalize`    | `retire-grep` | Sync specs, update Purposes, delete the emptied `grep-tool` spec, archive                                                                                                         | spec-only                               |

Every layer is a safe merge boundary: each leaves `master` working, with `grep` offered until `retire-grep`. Layers stay in one linear stack; none is independent, because each builds on the core of the layer below. Use `$gh-stack` for every branch and `$openspec-apply-change` for every implementation layer. Each layer that changes a tool declaration follows the drain rule of `tool-calling` "Search declaration cutover drains prior Runs".

Review budget exception: the proposal layer carries about 4,500 authored delta lines, because removing `grep` renames requirements across 22 capabilities (grilling Q45). `local` and `chats` exceed the about-2,000-line target because each deletes a tool together with its replacement, its fixtures, and its tests (`search_conversations` appears in 58 code files, `knowledge_search` in 33); splitting them would leave a layer with a deleted tool and no replacement. `core` is mostly pure moves, measured with rename detection.

## 1. Core extraction (`unified-search-tool/core`)

- [ ] 1.1 Move `apps/api/src/tools/grep/*` into `apps/api/src/tools/search/core/` and keep `grep` as a front end over the core; verify the `grep` unit and integration tests pass unchanged and `pnpm lint:boundaries` passes.
- [ ] 1.2 Define `SEARCH_ADAPTER_POINT` and the walked-scope building blocks, export them from `apps/api/src/sdk.ts`, and register each walked adapter from the feature that owns its corpus: host paths and `machine://` from the tools feature, `kb://` from the Knowledge feature, `skill://` from the skills feature; verify `sdk.test.ts`, that the core imports no Knowledge or skills module, and `pnpm lint:boundaries`.
- [ ] 1.3 Make the core result unit the corpus item with passages, with the `grep` front end rendering file runs; verify the `grep` model-text and artifact snapshot tests stay byte-identical.

## 2. Search over local scopes (`unified-search-tool/local`)

- [ ] 2.1 Register `search` (offered without `machines.default`) with the strict input and its bounds; verify scenarios "Unknown property is refused", "Both modes are refused", "An objective in a query search is refused", "A query search without scopes is refused", "Search without a default Machine still searches Chats and Knowledge".
- [ ] 2.2 Check modes against adapters before admission; verify "A query over a Machine path fails before the walk" and "An unregistered scheme is refused".
- [ ] 2.3 Report scope outcomes per submitted scope and keep other scopes on an adapter failure; verify "A sleeping laptop does not hide the Chats", "An unknown Machine fails only its scope", and "A refused exact path looks missing".
- [ ] 2.4 Render corpus items, scope-outcome lines, and each notice once; verify "A file-only result carries no notice", "A mixed result carries both notices", and the `tool-result-rendering` scenario "An unavailable scope is named".
- [ ] 2.5 Add `tools.search` to the schema, defaults, and loader; make the `grep` front end read `tools.search` bounds and keep its own `grep` permission group; refuse `tools.grep` and the `knowledge_search` prompt id; verify "A leftover grep block fails startup" and "A retired prompt override fails startup".
- [ ] 2.6 Declare `scopes` for `tools.permissions.search` with the fifth and sixth exceptions, and replace the `knowledge_search` example group with `search`; verify `portable-tool-policy.test.ts`, "Prefix of a glob scope is the matched identity", and "A grep scope does not miss a bare reject".
- [ ] 2.7 Add `apps/api/src/prompts/tools/search.md`, make `grep.md` prefer `search`, and update `read.md`; verify `tool-descriptions.test.ts`.
- [ ] 2.8 Add the retired-renderer map to the rendering function and delete `knowledge_search` (declaration, executor, cursor, prompt, offer rule); verify a replay fixture of a stored `knowledge_search` part renders as recorded, "Removed reader is not recreated from history", and "A stale permission group stays inert".
- [ ] 2.9 Add the `search` tool part to `packages/ui` and `apps/web` with its story; verify the story tests and the preview.
- [ ] 2.10 Add the glossary terms of [Grill the search tool name and glossary terms](https://github.com/usestead/stead/issues/2239#issuecomment-7468564507), with Scope outcome listing `complete`, `indexed`, `stopped`, and `unavailable` for a pattern search; update the tool reference and permission docs; create `.changeset/unified-search-tool.md`; verify `pnpm lint:markdown`.

## 3. Chats (`unified-search-tool/chats`)

- [ ] 3.1 Parse the `D` member in the shared selector grammar, with row and `M` members on Chat locators, and refuse it elsewhere; verify "A reserved unit fails on a text file", "A date listing takes row members", "A thirteenth month fails", and "A reversed window fails".
- [ ] 3.2 Add the date listing and the single-Chat date read; verify "Recap of a day yields pointers, then reads", "A long month continues", "An archived Chat is listed", "Sequence order does not prove period membership", and the negative isolation scenarios "Another owner's activity is invisible" and "Timeline discovery respects the tenant boundary".
- [ ] 3.3 Register the `chat://` adapter from the chats feature with query search over the chat search path, a single-Chat filter, `degraded` on embedding fallback, and RRF merge in the core; move the coverage gate from `search_conversations` to `search`; verify "A failed embedding call is degraded", "No embedding model is full", "One scope keeps its own order", "No score reaches the model", "A slow scope does not starve the others", "An empty query result names the pattern search", "A query search judges against its query", "Runs worker ignores its current tool offer for coverage admission", and the relevance harness with date-window fixtures.
- [ ] 3.4 Add literal pattern search on `chat://` with index preselection, in-process line verification, newest-first order, and the `indexed` outcome; verify "A literal match in an old Chat is found", "No literal match in any Chat", "A title match under a date window needs an in-range message", "A refused Chat looks missing", "A Chat passage names its message", "An indexed Chat scope warns in the text", and the negative isolation scenarios "Another owner's Chats are never candidates" and "Literal Chat pattern search respects the tenant boundary".
- [ ] 3.5 Delete `search_conversations` and its prompt, move its notice file next to `search`, refuse its prompt id, replace its example group, and keep its stored part readable; update the packaged recall prompt to use `:D` and `search`; verify a replay fixture, `tool-descriptions.test.ts`, and "A Chat corpus item shows its title".
- [ ] 3.6 Record the prompt scenarios "Relative phrase becomes an absolute window" and "Uncertain recollection stays a ranking signal" as a model-quality eval, not a deterministic test; add the glossary terms Date listing and Date window; update the Chat search docs and amend the changeset; verify `pnpm lint:markdown`.

## 4. Artifacts (`unified-search-tool/artifacts`)

- [ ] 4.1 Register the `artifact://` adapter over stored lines with whole-line matching and the finding re-check; verify "A spilled command output is searched", "A match across two pieces is found", "A newly rejected source is withheld", and "Another Chat's artifact is not found".
- [ ] 4.2 Document `artifact://` scopes in the tool reference and amend the changeset; verify `pnpm lint:markdown`.

## 5. Retire grep (`unified-search-tool/retire-grep`)

- [ ] 5.1 Move the `grep` walk, bound, rank, and admission tests onto the `search` entry point; verify each scenario carried over from `grep-tool` passes against `search`, for example "Budgets span Machines", "Thirty files put three implementations first", and "A refused exact path looks missing".
- [ ] 5.2 Delete the `grep` front end, declaration, prompt, prompt id, and permission group handling, and keep its stored-part renderer; verify "A stored grep result replays as recorded" and that `grep` is absent from `toolRegistry()`.
- [ ] 5.3 Remove remaining `grep` references from docs, prompts, and the web, and verify "Search declaration cutover drains prior Runs" in the deployment runbook; verify `pnpm lint`, `pnpm lint:markdown`, and the focused E2E for tool parts.
- [ ] 5.4 Amend the changeset and put `Closes #2250` and `Closes #2245` on this layer's PR.

## 6. Finalize (`unified-search-tool/finalize`)

- [ ] 6.1 Enter `unified-search-tool/finalize` with `$gh-stack` before `$openspec-sync-specs` writes, then sync every delta into `openspec/specs`.
- [ ] 6.2 Update the Purpose of `chat-search` and `walk-policy`, delete `openspec/specs/grep-tool/`, and check that `search-tool` carries the Purpose from its delta; verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
- [ ] 6.3 Check `openspec status --change unified-search-tool --json` and every task above for completion.

After 6.3, archive the change with `$openspec-archive-change`, record GitHub readiness evidence once in the finalize commit, publish the finalize PR as draft, self-review it, and run the review loop.
