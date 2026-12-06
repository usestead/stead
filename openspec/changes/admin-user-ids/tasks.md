# Tasks

## Delivery graph

- `admin-user-ids/proposal` from `master`: define the access contract and cutover (about 215 authored lines). Exit: strict OpenSpec validation and Markdown checks. Refs #2234.
- `admin-user-ids/cutover` from `admin-user-ids/proposal`: ship the config, API and web checks as one cutover (about 750 authored lines, with generated API churn separate). Exit: focused config, HTTP, isolation and browser checks, then published-head CI. Closes #2234. No cutover sub-issues.
- `admin-user-ids/finalize` from `admin-user-ids/cutover`: sync and archive the spec (about 300 authored lines). Exit: strict spec and change validation. Does not close an issue.

The proposal and finalize layers do not change runtime behavior. Deploy the API and web cutover together. Do not merge a UI-only restriction or a config-only grant. Use `$gh-stack` to enter each layer. Create the cutover only after proposal approval and use `$openspec-apply-change` for its tasks.

## 1. Cutover

- [ ] 1.1 Add `adminUserIds` to startup validation, runtime config, and the published schema. Verify omitted and empty lists deny all, valid IDs match exactly, and malformed lists fail startup.
- [ ] 1.2 Use the same session-bound predicate for the current-caller probe and all six org-unit lifecycle requests. In HTTP integration tests, verify invalid sessions get 401, an unlisted org owner gets 403, a listed user can create a root, and a listed outsider cannot read or change another organization's units. Verify removal denies the next protected request with the same session under the updated config and the response does not return the list.
- [ ] 1.3 Gate the rail entry and every Administration page on the server decision. Verify listed and unlisted accounts in a focused browser suite: direct navigation, navigation within the signed-in shell, the former settings route, and mobile entry visibility. Confirm normal account, model, and Machine access still works without the grant.
- [ ] 1.4 Update the config example, operator docs, threat model, and `.changeset/admin-user-ids.md`. Remove any completed roadmap item. Verify the docs explain ID lookup, empty-list behavior, and recovery. Build the API and regenerate the web API client. Verify a second generation produces no diff and run Markdown, formatting, and diff checks.

## 2. Finalize

Enter `admin-user-ids/finalize` with `$gh-stack` before `$openspec-sync-specs` writes.

- [ ] 2.1 Sync the delta requirements after the cutover passes its delivery gates. Verify the canonical requirements preserve unrelated behavior and run `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
- [ ] 2.2 Verify the proposal approval and each published layer's head CI, review completion, and unresolved threads. Record that evidence once in the finalize commit and confirm no tracked task remains open.

After the readiness check, use `$openspec-archive-change`. Publish the finalize draft, complete its review gates, and merge only with explicit permission.
