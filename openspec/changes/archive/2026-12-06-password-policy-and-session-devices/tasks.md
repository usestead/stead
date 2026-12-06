# Tasks

Use `$gh-stack` for branch placement and publication. After proposal approval, use `$openspec-apply-change` for only the next implementation layer. No issue tracks this change, at Leo's direction, so no PR carries `Closes`. The API layer is safe to merge alone: no data or security regresses, and a rejected password returns a coded `400`. Until the web layer merges, the current forms show a generic error for the new rejections and still mention 8 characters, so release both layers together. The web layer completes the owner-visible change.

## 1. `password-policy-and-session-devices/proposal`

Parent: `master`. Owns the proposal, design, delta specs, and this plan (about 550 authored lines). Exit evidence: strict change validation, Markdown and format checks, one review iteration, and the published approval gate. Do not start implementation before that gate.

## 2. `password-policy-and-session-devices/api`

Parent: `password-policy-and-session-devices/proposal`. Owns the password rules, the breached-password filter, the sign-in warning, session device summaries in the API, and the test fixtures those rules break (about 1,900 authored lines, plus the generated filter binary, migration metadata, OpenAPI, and web bindings). Keep the rules, their enforcement, their negative tests, and the fixture migration together, because this layer is what breaks the fixtures.

- [x] 2.1 Add the filter build script and the committed filter with its pinned digest under `src/auth/passwords/` (design D2, D3). Verify the HIBP license and record the attribution and the snapshot date. Prove with unit tests that a known corpus entry matches, a sample of non-entries stays near the target false-positive rate, and a missing, truncated, or altered file throws during module initialization. Prove that `nest build` copies the file into `dist`, and that `pnpm lint:boundaries` passes. Report in the PR the share of a public long-passphrase list that the filter matches.
- [x] 2.2 Add one shared test password constant of at least 15 code points that the filter does not match and that contains no fixture account word. Move every API test and the e2e helper `e2e/support/auth-helpers.ts` to it, and update assertions on the old class-validator length message. Prove with `rg` that no register or password-change fixture keeps a password under 15 code points.
- [x] 2.3 Add `PasswordPolicyService` and enforce it in registration and password change, with the documented password-error envelope in OpenAPI (design D1). Replace the character-count limit in `RegisterDto` with the shared byte check. Cover each `password-policy` scenario at the controller or integration seam: the 15-code-point edge, the 72-byte edge with multibyte input, rule order, the check before the existence lookup, a short part, a null name, and stored account words at password change. Use a breached sample of at least 15 code points that the filter confirms. Prove that no rejection creates a user or changes a password or session.
- [x] 2.4 Generate the `sessions.password_check` migration. Record the warning on sign-in and clear it in `rotatePassword` (design D4). Registration cannot create a breached account, so seed the bcrypt hash of the confirmed breached sample through the test database. Prove in the API integration suite: a breached and a compliant sign-in, no check on an incorrect password, a cleared warning after a password change, and isolation between two users. Confirm `pnpm db:generate` reports no schema changes after the migration.
- [x] 2.5 Add `device` and `activityDevice` to `SessionResponse` with `bowser` (design D5). Test Safari on iPhone, Chrome on Windows, Firefox on Linux, an Android phone, an empty value, and an unknown value. Regenerate OpenAPI and web bindings twice and confirm a stable second run. Update the threat model and the operator auth documentation, and create `.changeset/password-policy-and-session-devices.md`. Run API lint, typecheck, and the affected unit and integration suites. Report generated churn separately.

## 3. `password-policy-and-session-devices/web`

Parent: `password-policy-and-session-devices/api`. Owns the strength preview, the warning banner, the session row layout, and the breadcrumb (about 1,300 authored lines).

- [x] 3.1 Add `NewPasswordField` with lazy zxcvbn-ts and use it on the registration and password pages (design D6). Map the API `code` values to field errors. Prove with stories and component tests the remaining-character count, the strength bar, the breach line, and a server breach rejection shown at the field. Confirm with the Next build output that zxcvbn-ts stays out of other routes' bundles.
- [x] 3.2 Show the weak-password banner in the signed-in shell from `passwordCheck`, with a link to the password page. Hide it after a successful password change. Prove with stories and a focused browser test that seeds a breached password hash through the e2e database seam (`e2e/support/seed-sql.ts`), signs in, and then changes the password.
- [x] 3.3 Rebuild the session rows around the device summary, with times and IPs below and raw User-Agent values in a details area. Show both summaries when they differ, and "Unknown device" for a `null` summary. Update the stories and the existing session browser test, which must open the details area to assert raw values.
- [x] 3.4 Add breadcrumb sub-pages to the area definition and render Settings › Account & security › Change password with a linked middle crumb (design D7). Prove with a `settings-chrome` story and a browser assertion on the password page.
- [x] 3.5 Amend the changeset. Run web lint, typecheck, and tests; Storybook story tests for the touched components; and the focused browser specs. Link desktop and narrow previews on the PR, with synthetic data only.

## 4. `password-policy-and-session-devices/finalize`

Parent: `password-policy-and-session-devices/web`. Owns canonical spec sync, task records, and archive movement (about 300 authored lines). Enter the finalize branch with `$gh-stack` before spec sync writes any file.

- [x] 4.1 Run `$openspec-sync-specs`. Check the new `password-policy` capability and the `account-session-security` delta. Validate the spec set and the change set in strict mode.
- [x] 4.2 Verify all planning artifacts and pre-archive tasks. Check the published approval, current-head CI and bot results of the lower layers, and absence of actionable unresolved threads. Record the evidence once here.

Readiness evidence, recorded 2026-12-06: all four artifacts are done, and every task above is ticked. `pnpm exec openspec validate --specs --strict` and `--all --strict` pass. Leo approved the proposal in the delivery session. #2227 carries no GitHub Approval or approval comment yet, so the published approval is still owed before merge. Current-head CI and threads:

- #2227 at `a72d24c7`: 24 passed, 8 skipped.
- #2229 at `3e66f240`: 48 passed, 1 skipped, including the mutation gate and `codecov/patch`. An earlier head hit the known `Tests / machine-protocol` flake, which passed on rerun.
- #2230 at `77264b47`: 48 passed, 1 skipped, including the story tests and both e2e specs.

None of the three has an unresolved thread. Codex reviewed each PR on ready. Its one finding on #2229 (the provisional filter) is fixed and resolved. Copilot and cubic posted no review.

Task 3.5 previews: Vercel skipped the Storybook deployment as not affected, so the PR has no preview link. The account security, change password, weak-password banner, and Timestamp stories were checked in Chrome from a local Storybook at desktop width and at the 320 px "Small mobile" viewport.

After readiness, use `$openspec-archive-change` and verify the moved change. Publish the finalize draft, self-review its parent-relative diff, and run the ready-PR review loop. Merge requires explicit permission.

## Workflow follow-up

- Track GeoIP for session IPs as a separate decision.
- Track a full local Pwned Passwords index as deep backlog.
