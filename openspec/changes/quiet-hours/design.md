# Design

## Context

- `personalization` is the precedent for owner-keyed account data: its own table with `user_id` as primary key, forced RLS, no public-read branch, and `GET/PATCH /api/v1/me/personalization`. Its design D9 keeps product fields off `users`.
- `personalization` is model context. Its fields are rendered into the system prompt. Quiet hours must never join that path.
- The signed-in layout `apps/web/app/(app)/layout.tsx` is a server component. It stays mounted across in-app navigation, so it mounts once per full page load. That matches "on load".
- `apps/web/lib/greeting.ts` owns line pools, `pick`, `fill`, and the nameless twins. `greetingName` picks the name.
- Settings pages follow `settings-sections.ts` and `SectionPage`. The web service folder pattern is `apps/web/lib/services/personalization` (query keys, query hook, optimistic scoped mutation).

## Goals / Non-Goals

**Goals:** one window per owner, enforced shape, owner-only datastore access, a notice that is friction and not a lock, and one settings control.

**Non-Goals:** break reminders, a per-weekday schedule, notification muting, server-side enforcement, a stored time zone, and a timer that raises the notice while the app is open.

## Decisions

### D1. Own table `quiet_hours`, keyed by owner

`quiet_hours(user_id text primary key references users on delete cascade, start_minute smallint not null, end_minute smallint not null, created_at, updated_at)`. No row means off.

- Check constraints repeat the contract in the datastore: both values in `0..1439`, both multiples of 15, and `start_minute <> end_minute`. The DTO rejects the same inputs first with a readable error.
- RLS is enabled and forced. Four owner policies compare `user_id` to `current_setting('app.current_user_id', true)`. No public-read branch.
- Alternative rejected: columns on `personalization`. That table is model-context data with an `enabled` master switch whose meaning differs. A shared row also invites a future prompt template to reach the window, which the spec forbids. Alternative rejected: columns on `users`, for the reasons in personalization D9.
- Alternative rejected: a nullable `enabled` flag with retained times. "Off" would then keep stale times and need a second state. Deleting the row is simpler, and the default window on re-enable is the same 23:00 to 07:00 every time.
- Minute columns rather than `time` columns: the contract is minutes since midnight, the checks stay integer arithmetic, and there is no time-zone semantics to misread.

### D2. API: `GET`, `PUT`, `DELETE` on `/api/v1/me/quiet-hours`

- `GET` returns `{ window: { startMinute, endMinute } | null }`. It never returns 404, like personalization, so the client has no first-use branch.
- `PUT` replaces the window with both values and returns the same body. It is an idempotent upsert on the key.
- `DELETE` clears the window and returns 204. It is idempotent.
- Alternative rejected: `PATCH`. The window is one atomic pair with a cross-field rule (`start <> end`). A partial update validates against stored state and can fail from a race between two devices. `PUT` carries both values, so the rule is checked on the request alone.
- The owner always comes from `@CurrentUser()`. No route, query, or body field names a user.
- `operationId`s: `getQuietHours`, `setQuietHours`, `clearQuietHours`. The OpenAPI document and generated web client regenerate, and a second generation must give no diff (generated churn is counted separately).
- No repository class: the service runs two short statements under `TenantDbService.runAs`. A repository would be a pass-through layer (CODING_STANDARDS).

### D3. Web reads the window with TanStack Query

`apps/web/lib/services/quiet-hours` mirrors the personalization folder: `quietHoursQueryKeys`, `useQuietHoursQuery`, and `useSetQuietHoursMutation` / `useClearQuietHoursMutation` with an optimistic patch, rollback on error, invalidation on settle, and a shared mutation `scope` so rapid changes run in order. Each queued edit patches the cache before the scope starts its request, so only the last pending quiet-hours mutation rolls back on error and invalidates on settle; an earlier one never overwrites a later edit's patch.

### D4. The gate lives in the signed-in layout, as a client wrapper

- The server layout stays a server component and wraps `children` in a client `QuietHoursGate`. The gate runs `useQuietHoursQuery`.
- Evaluation: the gate reads the device clock and computes "inside the window" on mount, when the data resolves or changes, on every in-app navigation, and on every `visibilitychange` to `visible`. The gate stays mounted across navigation, so leaving Wellbeing after the window ended reads the current clock. The Page Visibility API fires that event for a tab switch, a minimized window, and switching away from an installed PWA, on desktop and mobile. It sets no timer: a window that begins while the page stays visible does not interrupt, but the next return catches it.
- The notice is an opaque, fixed, full-viewport layer above the shell. The shell is already rendered underneath.
- While the query is pending, no notice shows. If the request fails, the gate fails open and shows no notice. A failed read of a wellbeing preference must not lock the owner out. Cost: a short flash of the page before the notice on a slow connection. Accepted. Alternative rejected: hold a blank page until the read resolves, which taxes every load for a rare window. Alternative rejected: cache the window in `localStorage` to avoid the flash. That adds a second source of truth that can disagree across devices.
- Public shares live outside the signed-in layout, so they stay ungated by construction.
- Window arithmetic, with `m` the minutes since local midnight and `s`, `e` the bounds:
  - `s < e`: inside when `s <= m < e`.
  - `s > e` (crosses midnight): inside when `m >= s` or `m < e`.
  - `m` comes from the local clock fields, so a clock change keeps wall-clock bounds.
- The pure function lives in `apps/web/lib` beside `calendar-day.ts`, with table tests for both shapes and the boundaries.

### D5. Dismissal lasts while the page stays visible

- "Open Stead anyway" sets component state only. Nothing is written to storage.
- A `visibilitychange` to `hidden` clears the dismissal, so the next return inside the window shows the notice again. A reload clears it too, since the state is not persisted.
- Alternative rejected: a `localStorage` end instant that holds until the window ends. Leo chose a notice on every return, which is a stronger nudge and removes storage, its error handling, and the cross-tab case.
- The gate re-reads the window on every return: the query sets `refetchOnWindowFocus: "always"`, because the app's 60-second default `staleTime` would otherwise skip a refetch on a quick return. A window edited on another device applies at the next return. While a quiet-hours edit is pending, a return skips that read, because it would overwrite the edit's optimistic patch; the last edit's settle re-reads the window.

### D6. "Adjust quiet hours" and the settings page itself

- The secondary action is a link to `/settings/wellbeing`. It does not dismiss.
- The gate does not cover the Wellbeing page: the owner who came to adjust cannot be blocked from adjusting. Opening any other page by in-app navigation shows the notice again until the owner opens anyway or the window ends or is cleared. Alternative rejected: let "Adjust" count as "open anyway". It makes the secondary action a silent bypass.

### D7. Notice copy from the greeting engine

- Add a quiet-hours pool to `apps/web/lib/greeting.ts`: a short list of heading and subline pairs, for example "It's quiet hours, {name}" with "You asked Stead to remind you to step away around now." Reuse `pick`, `fill`, and the `NAMELESS` twins so an owner without a name gets a clean line.
- Export one function, `drawQuietHours(name, roll)`, returning `{ heading, subline }`. The caller supplies the roll, as `drawGreeting` does, so tests are deterministic and the line is drawn once per mount.
- No slots, weekday, special-day, or rarity tiers: YAGNI for a notice the owner sees rarely. The pool can grow later without an interface change.
- The name comes from `greetingName` with the same personalization and account sources the new-chat page uses. If those reads fail, the notice is nameless.
- Layout (adopted from Claude's mobile notice, shape only): centered, an icon (existing lucide `MoonIcon`, no custom art), heading, subline, a full-width primary button, and a secondary button. Primary: "Open Stead anyway". Secondary: "Adjust quiet hours". The primary button receives focus on show. The notice is a modal-like region with a heading and is keyboard operable.

### D8. Wellbeing settings UX

Claude's page is a row of seven weekday chips, then one start and end row per selected day. Stead has one window, so the grid goes away.

- A section "Wellbeing" at `/settings/wellbeing`, in the Preferences group beside Appearance, with a `HeartIcon`-class lucide icon. Title "Wellbeing". Card: "Quiet hours", with a description such as "Get a reminder to step away when you open Stead in this window. You can open Stead anyway."
- One `Switch` for quiet hours.
- When on, one row: "From [start] to [end]". Each is a `Select` of 96 options in 15-minute steps, labeled with the device locale's time format. The option equal to the other bound is disabled, so start equal to end cannot be chosen.
- When the end is earlier than the start, a "next day" hint follows the end select.
- A plain summary line below: "Every day, 7 h 30 min". Duration is `(end - start + 1440) mod 1440`, written as hours and minutes, omitting a zero part.
- First switch-on sets 23:00 to 07:00 through `PUT`. Switch-off calls `DELETE`. There is no retained draft.
- Save feedback: autosave on each change, with `toast.success("Quiet hours updated")`, and `toast.error("Couldn't update quiet hours")` on failure with rollback. This differs from the Personalization section, which uses an explicit save row because it edits long free text with a draft. These controls are discrete choices with no half-typed state, so an explicit save would only add a step. The toast call matches existing `toast.*` use in `lib/services/project/mutations.ts`.
- The section uses a disabled-skeleton state while the query loads.

### D9. Quiet hours never reach model context

- The module imports nothing from `personalization/context` and exports no prompt projection. The prompt template allowlist gains no quiet-hours path.
- Falsifier: a test that renders the system prompt for an owner who has a window and asserts the window values appear nowhere in the prompt or the receipt, and a test that the template context has no quiet-hours key.

## Threats

- Cross-tenant read or write: forced RLS with owner policies, an owner filter in the service as a seatbelt, and a negative test for another identity and for the empty identity.
- Public chat exposure: no public-read policy. The public-share path is unauthenticated and never reads the table.
- IDOR: no user id in any request. The owner is the session user.
- Information leak: the window is a wellbeing preference. It is returned only to its owner and never logged with other data.
- Bypass by design: the notice is client-side friction. Direct API calls, other clients, and Runs are unaffected. This is stated, not hidden.

## Risks / Trade-offs

- Flash of page before the notice on a slow read → accepted (D4); the gate fails open.
- The notice shows on every return inside the window, which can feel repetitive to an owner who keeps switching tabs → chosen by Leo as the intended nudge.
- Clock skew or a wrong device clock moves the window → each device uses its own clock by decision.
- A clock change inside a window → bounds are wall-clock minutes, so the notice follows the local clock.

## Migration Plan

Additive. One migration creates the table, enables and forces RLS, and adds four policies and the check constraints. Drizzle emits `ENABLE` only, so the migration appends `FORCE ROW LEVEL SECURITY` by hand with its header rationale, per the db AGENTS.md traps. No backfill. Rollback: revert the web and API layers so nothing reads or writes the table, then drop it in a new migration. The drop deletes every saved window and nothing restores it; owners set their window again. That loss is accepted, since a window is one preference that takes seconds to re-enter. Other existing data is unaffected. Run `pnpm db:provision-rls` after migrating.

## Open Questions

None that change specs or tasks. The exact wording of the pool lines and the settings description is decided at implementation.
