# Tasks

Use `$gh-stack` for branch placement and publication. After proposal approval, use `$openspec-apply-change` for only the next implementation layer. This is one feature issue with no cutover sub-issues. The API layer must remain safe without the web layer. Its API contracts can merge first. The web layer is the first point that satisfies the feature issue.

## 1. `account-session-security/proposal`

Parent: `master`. Owns the proposal, design, delta spec, and this plan (about 225 authored lines). Refs #2184. Exit evidence: strict change validation, Markdown and format checks, parent-relative review, and the published approval gate. Do not start implementation before that gate.

## 2. `account-session-security/api`

Parent: `account-session-security/proposal`. Owns storage, API, and security invariants (about 1,550 authored lines, plus generated migration metadata, OpenAPI, and web bindings). Refs #2184. Keep credential fencing, rotation, and revocation together.

- [x] 2.1 Generate the nullable session activity migration. Record request samples independently of idle expiry. Keep creation data and existing `lastSeenAt` behavior. Prove sample consistency, debounce, expiry, and heartbeat exclusion against the auth integration seam.
- [x] 2.2 Verify the current password and enforce the password policy and rate limit. Test the byte limit and equivalent passwords. Fence password-based issuance and owner revocation with the atomic password and session change. Prove both race orders, rollback, stale caller rejection, no-password rejection, and new-cookie continuity in the API integration suite. Document the release gate: drain all unfenced sign-in handlers and their in-flight sign-ins before admitting password changes. Use the coordinated deploy procedure for deployment and rollback.
- [x] 2.3 Expose activity fields without token or cross-user disclosure. Prove isolation for list and revoke. Regenerate OpenAPI and web bindings twice and confirm stable output. Update affected docs and create `.changeset/account-session-security.md`. Verify API lint, types, and the affected suites. Report generated churn separately.

## 3. `account-session-security/web`

Parent: `account-session-security/api`. Owns account security UI, browser reconnection, and well-known routing (about 1,450 authored lines). Closes #2184. Exit evidence includes browser coverage at the web origin and the published head checks.

- [x] 3.1 Show active sessions and separate creation and activity details. Add individual and bulk revocation of other sessions. Confirm destructive actions. Keep the list and originating browser intact on failure. Prove empty, unavailable, current, and revoked states with focused stories and browser coverage.
- [x] 3.2 Add the protected password page, password-manager autocomplete, and the browser-side continuation on rotation. Prove incorrect-password errors do not end the session. Prove that stale HTTP and live responses do not sign out tabs with the new cookie, while an independently signed-in browser loses access. Verify that reconnection does not grant live access to revoked credentials.
- [x] 3.3 Add and verify the public 302 and real probe 404. Prove sign-in returns to the password form. Update affected docs and amend the change's changeset. Run focused web and browser checks. If available, link rendered desktop and narrow screenshots or preview URLs on the PR, using synthetic data only.

## 4. `account-session-security/finalize`

Parent: `account-session-security/web`. Owns canonical spec sync, task records, and archive movement (about 320 authored lines). Refs #2184. Enter the finalize branch with `$gh-stack` before spec sync writes any file.

- [x] 4.1 Run `$openspec-sync-specs`. Check the canonical capability and validate the spec set and change set in strict mode.
- [x] 4.2 Verify all planning artifacts and pre-archive tasks. Check the published approval, current-head CI and bot results of the lower layers, and absence of actionable unresolved threads. Record the evidence once here.

Readiness evidence, recorded 2026-12-06: all four artifacts are done, and `openspec validate --specs --strict` and `--all --strict` pass. Leo approved the proposal in the delivery session; #2186 carries no GitHub Approval or approval comment. #2186 (`740003ee1a`: 22 passed, 8 skipped) and #2192 (`cbd6ebb02b`: 46 passed, 1 skipped) are green with no unresolved threads. #2208 moved to `60ff8dbeff`; at archive time its checks were still running (21 passed, 16 pending), and Leo directed archival without waiting for them.

After readiness, use `$openspec-archive-change` and verify the moved change. Publish the finalize draft, self-review its parent-relative diff, and run the ready-PR review loop. Merge requires explicit permission.
