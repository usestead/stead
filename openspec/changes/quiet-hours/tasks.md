# Tasks

## Delivery graph

- `quiet-hours/proposal` from `master`: planning artifacts only (about 700 authored lines). Exit: `pnpm exec openspec validate quiet-hours --strict`, `pnpm lint:markdown`, `pnpm format:check`, `git diff --check`. Refs #2300.
- `quiet-hours/api` from `quiet-hours/proposal`: table, migration, forced RLS, module, DTOs, owner-scoped endpoint, glossary terms, and the first `.changeset/quiet-hours.md` (about 900 authored lines; the Drizzle snapshot and regenerated OpenAPI document and client are generated churn, counted separately). Exit: focused API unit and integration tests including the negative isolation test, then published-head CI. Refs #2300.
- `quiet-hours/web` from `quiet-hours/api`: web service folder, window arithmetic, gate and notice, greeting pool, Wellbeing section, docs, threat-model note, changeset amendment (about 1,400 authored lines, including stories and tests). Exit: focused web unit, story, and browser checks, then published-head CI. Closes #2300.
- `quiet-hours/finalize` from `quiet-hours/web`: sync and archive the spec (about 350 authored lines). Does not close an issue.

Safe merge boundaries: the API layer is additive and leaves master working, because nothing reads the endpoint until the web layer lands. The web layer needs the API layer and merges after it. Layers form one linear stack: the web layer edits generated client files the API layer regenerates, so they are not independent.

Cutover sub-issues are not warranted. The change removes and replaces nothing, so no atomic switch exists to track, and the API layer merging alone leaves no half-built behavior. The issue closes on the web layer, whose merge satisfies the acceptance.

Use `$gh-stack` to create each layer branch and `$openspec-apply-change` for its tasks. Create no implementation branch before the proposal is approved. Each shipping layer updates its docs and the one changeset `.changeset/quiet-hours.md` (the API layer creates it, the web layer amends it), and removes any completed `ROADMAP.md` item.

## 1. API layer (`quiet-hours/api`)

- [x] 1.1 Add the `quiet_hours` schema and the generated migration with `FORCE ROW LEVEL SECURITY` appended and its header rationale. Verify `pnpm db:generate` then `pnpm --filter api db:check` report no drift, and the migration applies on a fresh database.
- [x] 1.2 Add the `quiet-hours` module with `GET`, `PUT`, `DELETE` on `/api/v1/me/quiet-hours`, DTO validation for the bound rules, and an owner filter in the service. Verify DTO unit tests for grid, range, equal bounds, and a missing field, and an integration test of set, replace, clear, and clear twice.
- [x] 1.3 Add the negative isolation tests next to the personalization ones: another identity and the empty identity read nothing, a cross-tenant write and clear change nothing, and the check constraints reject bad rows written directly. Verify with `pnpm --filter api test:integration` on the quiet-hours files.
- [x] 1.4 Prove quiet hours stay out of model context: a test that renders the prompt and receipt for an Owner with a window and finds no bound, and a test that the template context has no quiet-hours key. Verify the output test fails when a template renders a bound, and the context test fails when a quiet-hours key is added to the template context.
- [x] 1.5 Regenerate the OpenAPI document and web client. Verify a second generation gives no diff and OpenAPI lint passes.
- [x] 1.6 Add the glossary terms "Quiet hours" and "Quiet-hours notice", create `.changeset/quiet-hours.md`, and run `pnpm lint:markdown`, `pnpm format:check`, and `git diff --check`.

## 2. Web layer (`quiet-hours/web`)

- [x] 2.1 Add `apps/web/lib/services/quiet-hours` with query keys, the query hook, and optimistic set and clear mutations under one scope. Verify unit tests for the optimistic patch, rollback on error, and invalidation, in the style of the personalization tests.
- [x] 2.2 Add the window arithmetic in `apps/web/lib`: the inside-window test for both shapes. Verify table tests for the start bound, the exclusive end, and a crossing window before and after midnight.
- [x] 2.3 Add the quiet-hours pool and `drawQuietHours` to `apps/web/lib/greeting.ts`. Verify tests for deterministic draws, name filling, the nameless fallback with no `{name}` text left, and that every pool line keeps the existing line rules in `greeting.test.ts`.
- [x] 2.4 Add `QuietHoursGate` and the notice, and wrap `children` in `apps/web/app/(app)/layout.tsx`. Verify component tests for inside, outside, a failed read, no window, exempting the Wellbeing page, "Open Stead anyway", the notice returning after a `visibilitychange` to hidden and back, a window that began while hidden, and "Adjust quiet hours" not dismissing. Add a story for the notice and run the story tests.
- [x] 2.5 Add the Wellbeing section: an entry in `settings-sections.ts`, the page, the switch, the From and to selects, the "next day" hint, the summary line, autosave with toasts, and the disabled equal option. Verify component tests for first switch-on (23:00 to 07:00), switch-off clearing, the hint, the summary text, rollback with an error toast, and a story with preview URLs.
- [x] 2.6 Add one focused browser test: set a window that contains the current time, load a Chat deep link, see the notice, open anyway, hide and show the page and see the notice again, and confirm a public share stays ungated. Verify the test passes in CI. Local runs of this suite are unreliable on the development machine.
- [x] 2.7 Add the threat-model note and the amended changeset. The owner reference page belongs to 3.1, because its `spec` key needs `openspec/specs/quiet-hours`, which only the sync creates. Remove any completed `ROADMAP.md` item. Verify `pnpm lint:markdown`, `pnpm format:check`, and `git diff --check`.

## 3. Finalize (`quiet-hours/finalize`)

Enter `quiet-hours/finalize` with `$gh-stack` before `$openspec-sync-specs` writes.

- [x] 3.1 Sync the delta requirements after both implementation layers pass their delivery gates, and add the owner reference page `docs/product/reference/quiet-hours.md` with its entry in `docs/product/reference/index.md`. Verify the canonical `quiet-hours` spec matches the delta, and run `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
- [ ] 3.2 Verify the proposal approval and each published layer's head CI, review completion, and unresolved threads. Record that evidence once, as prose, in the finalize commit and confirm no tracked task remains open.

After the readiness check, use `$openspec-archive-change`. Publish the finalize draft, complete its review gates, and merge only with explicit permission.
