# Proposal

## Why

An owner who runs several Chats at once finds the ones that need them by the sidebar's `unread` and
`failed` marks. Those marks live in one browser tab. `useTrackedRuns()` starts them empty, so a
reload loses them, and the phone and the desktop disagree
([#1664](https://github.com/usestead/stead/issues/1664)). A Run that fails overnight leaves no mark
in the morning. Durable Runs exist so that the owner can walk away; the marks that call them back do
not survive the walk.

## What Changes

- Stead stores, for each user and Chat, the last finished turn Run whose outcome that user has
  seen: the **seen marker**.
- Each Chat list item and each live Chat record holds `unseenRun`: the id and the outcome
  (`completed` or `failed`) of the Chat's latest turn Run when the owner has not seen it, else
  `null`. The value is computed from stored Runs and the marker on each read.
- A new route, `PUT /api/v1/chats/:id/seen`, names the Run that the client displayed and moves the
  marker to it. A late request for an older Run changes nothing.
- The end of a Run and a move of the marker each push the Chat record, so every open device agrees
  without a reload.
- The web client reads the marks from the Chat record. It moves the marker only while the page is
  visible and shows that Run. The per-tab unseen state is deleted.
- The Chat list gains an **Unseen** view, and a shortcut and a command palette entry open the next
  Chat with an unseen outcome.
- Stead also stores how far the user has seen each Chat: the **seen position**. When a Chat opens, a
  **New** line separates what was seen from what was not, also between two parts of one reply. The
  Chat still opens at its end, and a button goes up to the line.

## Non-goals

- A `needs-input` state. It has no backend signal until approvals exist
  ([#778](https://github.com/usestead/stead/issues/778)).
- `processing` and `background`. Both already derive from Runs and jobs on every device.
- Toasts and desktop notifications. They stay as they are: each open tab raises its own.
- Push notifications to a closed browser. The marker is what a later change needs to withdraw one.
- An owner action that marks a Chat as unseen. See design D6.
- One mount of the live providers across the app areas
  ([#1996](https://github.com/usestead/stead/issues/1996)). A remount no longer loses a mark,
  because the mark no longer lives there.

## Assumptions

- A Chat has one reader, its owner, until shared Chats ship. The marker is keyed by user and Chat so
  that shared Chats add rows, not columns.
- The mark describes the latest turn Run only. An older failure behind a newer reply is history that
  the transcript shows.
- On 2026-12-31 Leo asked for the seen position and the line during his review of this proposal, and
  decided that a Chat opens at its end.
- On 2026-12-31 Leo delegated the choice of feature and any contract change to the implementer, so the
  implementation layers are stacked above this proposal before its review.

## Capabilities

### New Capabilities

- `unseen-chat-outcomes`: the seen marker, the derived unseen outcome on the Chat record, the route
  that moves the marker, live delivery, owner isolation, and the web marks, view, and shortcut.

### Modified Capabilities

None. `background-jobs` keeps the sidebar's order of precedence (`processing`, `background`,
`failed`, `unread`), and no spec states where `failed` and `unread` come from today.

## Impact

- `apps/api`: one table under forced RLS with a data step, one notify trigger, one route, one field
  on the Chat list item, and the regenerated OpenAPI document, live protocol, and web client.
- `apps/web`: the active-runs context, the Chat page presence effect, the sidebar rows, the Chat list
  view menu, the shortcut table, and the command palette.
- `docs/product/glossary.md`: the terms **Seen marker** and **Unseen outcome**.
