# Proposal

## Why

An owner has no way to ask Stead to nudge them away at fixed hours. Claude offers quiet hours as light friction: opening the app in the window shows a reminder with a way to continue. The window must follow the owner across devices, so it lives on the account. See [#2300](https://github.com/usestead/stead/issues/2300).

## What Changes

- Add one quiet-hours window per owner: a start and an end, the same every day, in 15-minute steps. It can cross midnight. A start equal to the end is rejected. No stored window means quiet hours are off.
- Add an owner-only table and an owner-scoped API to read, set, and clear the window. Quiet hours never reach model context.
- Show a full-page notice on load of any signed-in page, and again whenever the page becomes visible after a tab or app switch, when the device clock is inside the window, including chat deep links. Public shares stay ungated. The notice offers "Open Stead anyway" and "Adjust quiet hours".
- "Open Stead anyway" lasts only while the page stays visible. Hiding the page or reloading it ends the dismissal. Nothing is stored.
- Add a "Wellbeing" settings section: one switch, one "From to" row with a "next day" hint, a summary line, and autosave with a toast.
- Add a quiet-hours line pool to the new-chat greeting engine. The notice draws its heading and subline from it, with the same name filling.
- No stored time zone: each device checks its own clock, so travel needs no change.

Non-goals: break reminders, a per-weekday schedule, muting notifications, a server-side block, and any change to Runs that are already in progress.

## Capabilities

### New Capabilities

- `quiet-hours`: the owner's stored window, its datastore isolation, the notice on load and on return, the in-page dismissal, and the Wellbeing settings section.

### Modified Capabilities

None. The `personalization` capability is untouched: quiet hours are not model context.

## Impact

- API: new `quiet_hours` table with a migration, a `quiet-hours` module, and `GET`, `PUT`, `DELETE` on `/api/v1/me/quiet-hours`. The generated OpenAPI document and web client change.
- Web: a service folder, a gate in the signed-in layout, a Wellbeing settings page, and a quiet-hours pool in `apps/web/lib/greeting.ts`.
- Docs: glossary terms, an owner reference page, and a threat-model note. One changeset.
- No breaking change and no compatibility shim: the feature is additive.

Decisions that shape the design are in [design.md](design.md).
