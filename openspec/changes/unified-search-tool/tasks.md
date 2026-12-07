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

| Layer         | Parent        | Ownership                                                                                                                                                           | Estimate (authored lines) |
| ------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `core`        | `proposal`    | Move the `grep` executor into `apps/api/src/search/core`, add the search adapter point, and make `grep` a front end; no behavior change                             | ~1,800                    |
| `local`       | `core`        | Register `search` with pattern search over walked scopes, the corpus-item result, scope outcomes, `tools.search`, the `search` group, and delete `knowledge_search` | ~2,600                    |
| `chats`       | `local`       | Add the `chat://` adapter (literal and query), the `D` selector and date reads, and delete `search_conversations`                                                   | ~2,800                    |
| `artifacts`   | `chats`       | Add the `artifact://` adapter with finding re-checks                                                                                                                | ~700                      |
| `retire-grep` | `artifacts`   | Delete the `grep` front end, its prompt and configuration, and keep its stored-part renderer                                                                        | ~1,200                    |
| `finalize`    | `retire-grep` | Sync specs, update Purposes, delete the emptied `grep-tool` spec, archive                                                                                           | spec-only                 |

Every layer is a safe merge boundary: each leaves `master` working with both tools offered until `retire-grep`. Layers stay in one linear stack; none is independent, because each builds on the core of the layer below. Use `$gh-stack` for every branch and `$openspec-apply-change` for every implementation layer.

Review budget exception: the proposal layer carries about 4,000 authored delta lines, because removing `grep` renames requirements across 22 capabilities (grilling Q45). `local` and `chats` exceed the about-2,000-line target because each deletes a tool together with its replacement and tests; splitting them would leave a layer with a deleted tool and no replacement.

## 1. Core extraction (`unified-search-tool/core`)

- [ ] 1.1 Move `apps/api/src/tools/grep/*` into `apps/api/src/search/core/` and keep `grep` as a front end over the core; verify `pnpm --filter api test -- grep` and the `grep` integration tests pass unchanged.
- [ ] 1.2 Define `SEARCH_ADAPTER_POINT` in the SDK, export it from `apps/api/src/sdk.ts`, and register the walked adapter (host, `machine://`, `kb://`, `skill://`) from the Machines, Knowledge, and skills features; verify `sdk.test.ts` and `pnpm lint:boundaries`.
- [ ] 1.3 Make the core result unit the passage grouped by corpus item, with the `grep` front end rendering file runs; verify the `grep` model-text and artifact snapshot tests are byte-identical.

## 2. Search over local scopes (`unified-search-tool/local`)

- [ ] 2.1 Register `search` with the strict input, the one-mode rule, the mode check before admission (`unsupported_mode`), and the walked scopes; verify the `search-tool` input, mode, and scope scenarios in focused unit tests.
- [ ] 2.2 Report scope outcomes per scope, keep other scopes on a backend failure, and render scope-outcome lines and each notice once; verify the "A scope failure is reported for that scope" and "Each notice appears once in a result" scenarios.
- [ ] 2.3 Add `tools.search` to the schema, defaults, and loader; refuse `tools.grep` and retired prompt ids; keep stale permission groups inert; verify the `instance-config` scenarios in `config-loader.test.ts` and `prompt-loader.test.ts`.
- [ ] 2.4 Declare `scopes` for `tools.permissions.search`, project scopes as `tool-call-permissions` defines, and replace the two example groups with `search`; verify `portable-tool-policy.test.ts` and the permission scenarios.
- [ ] 2.5 Add `apps/api/src/prompts/tools/search.md`, make `grep.md` prefer `search`, and update `read.md`; verify `tool-descriptions.test.ts`.
- [ ] 2.6 Delete `knowledge_search` (declaration, executor, cursor, prompt, offer rule) and keep its stored-part renderer; verify a replay fixture of a stored `knowledge_search` part renders as recorded.
- [ ] 2.7 Render `search` parts in the web transcript; verify the story tests and preview for the new part.
- [ ] 2.8 Add the glossary terms of [Grill the search tool name and glossary terms](https://github.com/usestead/stead/issues/2239#issuecomment-7468564507), update the tool reference and permission docs, and create `.changeset/unified-search-tool.md`; verify `pnpm lint:markdown`.

## 3. Chats (`unified-search-tool/chats`)

- [ ] 3.1 Parse the `D` member in the shared selector grammar and refuse it on other sources; verify the `native-file-tools` unit-letter scenarios.
- [ ] 3.2 Add the date listing and the single-Chat date read to the Chat reader; verify the `conversation-reads` date scenarios, including owner isolation, in the API integration suite.
- [ ] 3.3 Register the `chat://` adapter with query search over the chat search path, `degraded` on embedding fallback, and RRF merge in the core; verify the `chat-search` and `search-tool` Chat query scenarios and the relevance harness with date-window fixtures.
- [ ] 3.4 Add literal pattern search on `chat://` with projection preselection, in-process line verification, newest-first order, and the byte bound; verify the literal Chat scenarios, including a negative isolation test for another owner's Chats.
- [ ] 3.5 Delete `search_conversations` and its prompt and notice file, and keep its stored-part renderer; update the packaged recall prompt to use `:D` and `search`; verify a replay fixture and `tool-descriptions.test.ts`.
- [ ] 3.6 Update the operator and reference docs for Chat search and amend `.changeset/unified-search-tool.md`; verify `pnpm lint:markdown`.

## 4. Artifacts (`unified-search-tool/artifacts`)

- [ ] 4.1 Register the `artifact://` adapter over stored line pieces with the finding re-check; verify the artifact scope and withheld-finding scenarios.
- [ ] 4.2 Document `artifact://` scopes in the tool reference and amend the changeset; verify `pnpm lint:markdown`.

## 5. Retire grep (`unified-search-tool/retire-grep`)

- [ ] 5.1 Delete the `grep` front end, declaration, prompt, and permission example, and keep its stored-part renderer; verify a replay fixture of a stored `grep` part and that `grep` is absent from `toolRegistry()`.
- [ ] 5.2 Remove remaining `grep` references from docs, prompts, and the web; verify `pnpm lint`, `pnpm lint:markdown`, and the focused E2E for tool parts.
- [ ] 5.3 Amend the changeset and put `Closes #2250` and `Closes #2245` on this layer's PR.

## 6. Finalize (`unified-search-tool/finalize`)

- [ ] 6.1 Enter `unified-search-tool/finalize` with `$gh-stack` before `$openspec-sync-specs` writes, then sync every delta into `openspec/specs`.
- [ ] 6.2 Update the Purpose of `chat-search` and `walk-policy`, delete `openspec/specs/grep-tool/`, and add a Purpose to `search-tool`; verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
- [ ] 6.3 Check `openspec status --change unified-search-tool --json` and every task above for completion.

After 6.3, archive the change with `$openspec-archive-change`, record GitHub readiness evidence once in the finalize commit, publish the finalize PR as draft, self-review it, and run the review loop.
