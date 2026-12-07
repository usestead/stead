# Tasks

## Delivery graph

- `admin-user-ids/proposal` from `master`: define the access contract and cutover (about 215 authored lines). Exit: strict OpenSpec validation and Markdown checks. Refs #2234.
- `admin-user-ids/cutover` from `admin-user-ids/proposal`: ship the config, API and web checks as one cutover (about 750 authored lines, with generated API churn separate). Exit: focused config, HTTP, isolation and browser checks, then published-head CI. Closes #2234. No cutover sub-issues.
- `admin-user-ids/finalize` from `admin-user-ids/cutover`: sync and archive the spec (about 300 authored lines). Exit: strict spec and change validation. Does not close an issue.

The proposal and finalize layers do not change runtime behavior. Deploy the API and web cutover together. Do not merge a UI-only restriction or a config-only grant. Use `$gh-stack` to enter each layer. Create the cutover only after proposal approval and use `$openspec-apply-change` for its tasks.

## 1. Cutover

- [x] 1.1 Add `adminUserIds` to startup validation, runtime config, and the published schema. Verify omitted and empty lists deny all, valid IDs match exactly, and malformed lists fail startup.
- [x] 1.2 Use the same session-bound predicate for `/auth/v1/me` and all six org-unit lifecycle requests. Verify 401 and 403 on each lifecycle route. Verify a listed user can create a root, a listed outsider cannot read or change foreign units, and a listed member cannot act above their org role. Keep the existing cross-root move denials and membership endpoint tests. Verify `/me` returns only the caller's flag with `no-store` and removal denies new protected requests with the same session.
- [x] 1.3 Gate fresh Administration page requests with a server-only `/me` call. Reuse the sidebar query for the entry. Seed a known ID in the test installation config before API startup. Verify listed and unlisted accounts on direct and in-app navigation, the former settings route, and mobile entry visibility. Verify new protected requests from a warm session after revocation. Confirm normal account, model, and Machine access still works without the grant.
- [x] 1.4 Update the config example, operator docs, threat model, and `.changeset/admin-user-ids.md`. Remove any completed roadmap item. Verify the docs explain ID lookup, empty-list behavior, and recovery. Build the API and regenerate the web API client. Verify a second generation produces no diff and run Markdown, formatting, and diff checks.

## 2. Finalize

Enter `admin-user-ids/finalize` with `$gh-stack` before `$openspec-sync-specs` writes.

- [x] 2.1 Sync the delta requirements after the cutover passes its delivery gates. Verify the canonical requirements preserve unrelated behavior and run `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
- [x] 2.2 Verify the proposal approval and each published layer's head CI, review completion, and unresolved threads. Record that evidence once in the finalize commit and confirm no tracked task remains open.

After the readiness check, use `$openspec-archive-change`. Publish the finalize draft, complete its review gates, and merge only with explicit permission.

## Finalization evidence

Leo [approved `4468e54`](https://github.com/usestead/stead/pull/2236#issuecomment-7467835387). The proposal artifacts on `0033903` match that revision. Proposal CI passed 24 checks and skipped 8. [Codex completed review on `0033903`](https://github.com/usestead/stead/pull/2236#issuecomment-7468314405).

Cutover [#2240](https://github.com/usestead/stead/pull/2240) at `a1cfd9b` passed 48 checks and skipped 1. Patch coverage was 86.36%. [Codex completed review on `a1cfd9b`](https://github.com/usestead/stead/pull/2240#issuecomment-7469140494). The [ready-head watch](https://github.com/usestead/stead/pull/2240#issuecomment-7469411909) lasted 17 minutes. Neither PR had open review threads at finalization. Leo confirmed that the completed reviews were sufficient to proceed without Pullfrog or Greptile.

After review fixes, cutover `8d7e3c0` passed 49 checks and skipped 1. Patch coverage was 86.67%. [Codex completed review on the new head](https://github.com/usestead/stead/pull/2240#issuecomment-7490916554). [CodeRabbit approved it](https://github.com/usestead/stead/pull/2240#issuecomment-7490206689), and its inline threads were resolved after the ready-head watch.

Strict validation passed for 77 specs and all 81 active items before the archive. The sync preserves unrelated requirements. It corrects the mobile scenario title to match its approved steps without changing those steps.
