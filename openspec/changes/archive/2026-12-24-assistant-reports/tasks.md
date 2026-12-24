## Delivery graph

Serves [#2471](https://github.com/usestead/stead/issues/2471). Leo asked on 2026-12-24 for the spec
and the implementation as one series of draft PRs, with the scope left to the author. That request
authorizes the implementation layers before the proposal merges. It does not authorize a merge.

```text
master <- assistant-reports/proposal
       <- assistant-reports/store-and-tool
       <- assistant-reports/owner-surface
       <- assistant-reports/administration-surface
       <- assistant-reports/finalize
```

| Layer | Branch                                     | Parent                                     | Owns                                                           | Authored estimate | Closes              |
| ----- | ------------------------------------------ | ------------------------------------------ | -------------------------------------------------------------- | ----------------: | ------------------- |
| 1     | `assistant-reports/store-and-tool`         | `assistant-reports/proposal`               | The `reports` table, RLS, the store, the `report` tool, config |              ~800 | none (`Refs #2471`) |
| 2     | `assistant-reports/owner-surface`          | `assistant-reports/store-and-tool`         | Owner routes, the client, Settings → Reports                   |            ~1,000 | none (`Refs #2471`) |
| 3     | `assistant-reports/administration-surface` | `assistant-reports/owner-surface`          | The Administration policy, route, page, and threat model       |              ~600 | `Closes #2471`      |
| F     | `assistant-reports/finalize`               | `assistant-reports/administration-surface` | Spec sync, task records, and archive                           |       ~0 authored | none                |

The layers are one linear stack, because each reads what the layer below adds. Each merges alone:

- after layer 1, the assistant records reports, and no page shows them;
- after layer 2, an owner sees and deletes own reports;
- after layer 3, administrators see the reports of all owners.

The cross-owner read is a layer of its own, so that a reviewer can judge or reject it alone.
Create, publish, and rebase each layer with `$gh-stack`. Implement each layer with
`$openspec-apply-change`. Layer 1 creates `.changeset/assistant-reports.md`; later layers amend it.

## 1. `assistant-reports/store-and-tool`

- [x] 1.1 Add the `reports` table with forced RLS, the owner policy, the composite Chat foreign key, and the checks (design D1). Verify that `pnpm db:generate` then reports no schema changes and `pnpm --filter api db:check` passes.
- [x] 1.2 Add the report store (D1, D3). Verify with database tests for "A provider repeats a tool call ID", "The limit stops a loop", and "A report after a model switch".
- [x] 1.3 Add the `report` tool and its packaged description (D2, D4). Verify with tests for both record scenarios, "An oversized description is refused", "An unknown type is refused", "The model names another owner", "The description quotes a provider key", "The database refuses the write", "A read-only Run records a report", and "The operator turns reports off".
- [x] 1.4 Verify isolation in the database: no identity reads no row; owner B reads, inserts, and deletes no row of owner A; "A fork starts with no reports"; "The owner deletes the source Chat".
- [x] 1.5 Add the `report` allow group to the example configuration and the portable policy, the tool reference page, the glossary term, and `.changeset/assistant-reports.md`. Verify with the config loader test and `pnpm lint:markdown`.

## 2. `assistant-reports/owner-surface`

- [x] 2.1 Add the owner list and delete routes (D6). Verify with integration tests for "The owner filters by type", "The owner deletes the last item of a page", "Another owner lists reports", and "Another owner deletes a report".
- [x] 2.2 Regenerate the OpenAPI document and the web client. Verify OpenAPI lint and a clean second generation.
- [x] 2.3 Add Settings → Reports (D7). Verify with stories for the list, the filter, delete, "The owner has no reports", "The owner opens the source of a report", and "A description contains markup".
- [x] 2.4 Add the owner page to the product documentation and amend the changeset. Verify `pnpm lint:markdown`.

## 3. `assistant-reports/administration-surface`

- [x] 3.1 Add the SELECT-only Administration policy and the marked read (D5). Verify with database tests that the marked read returns the rows of two owners and writes nothing, and that an owner transaction without the marker still sees no foreign row, also when the marker is set together with an owner identity. Add a source test that one file sets the marker, transaction-local.
- [x] 3.2 Add the Administration route (D6). Verify with integration tests for "An administrator lists all reports", "A user without Administration access is refused", and "An administrator tries to delete a report of another owner".
- [x] 3.3 Add Administration → Reports (D7) with stories for the list, the ids without a Chat link, and "A description contains markup".
- [x] 3.4 Update the threat model and the administration page, which today say that Administration shows no foreign rows. Amend the changeset. Verify `pnpm lint:markdown`.
- [x] 3.5 Verify the feature in a running stack: one Run records a report, the owner sees it in Settings, and an administrator sees it in Administration.

## 4. `assistant-reports/finalize`

Create this layer with `$gh-stack` before `$openspec-sync-specs` writes, and only after the layers
above are published and their CI is green.

- [x] 4.1 Run `$openspec-sync-specs`, and change `spec` to `assistant-reports` in the frontmatter of the tool reference page. Verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
- [x] 4.2 Confirm archive readiness from GitHub: approval, CI, and reviews of each layer.

Archive movement follows the tasks above, then the finalize draft and its review loop.

Readiness, read from GitHub on 2026-12-24:

- CI passed on the head of each layer: [#2473](https://github.com/usestead/stead/pull/2473) at `8c29583feb`, [#2474](https://github.com/usestead/stead/pull/2474) at `620b3b04be`, [#2476](https://github.com/usestead/stead/pull/2476) at `d6c121de1c`, and [#2477](https://github.com/usestead/stead/pull/2477) at `69d05710a2`.
- No review thread was open. All layers were drafts, and no review bot had reviewed them. Those reviews are still outstanding.
- The proposal had no GitHub approval. Leo asked for the finalize layer and the archive in the working session, and the archive follows that request. It authorizes no merge.
- The feature ran in a real stack at those heads: a Run recorded a report, the owner read and deleted it, and an administrator read it. Another user got an empty list, `404` for a delete, and `403` for the Administration route.
- After the archive, one web fix to the list footer moved #2476 to `a206b7db5d` and #2477 to `1e9f227e48`. The contract did not change. Stories cover the fix, and the real-stack run was not repeated. The CI results of these heads are on the PRs.
