---
"api": minor
"web": minor
---

- A Chat whose reply finished or whose Run failed while the owner was away stays
  marked in the sidebar after a reload and on every device. The mark clears
  everywhere once a visible, focused page shows how the Run ended. Until now the
  marks lived in one browser tab.
- The Chat list's view menu has an Unseen view, and Ctrl+Shift+L (⌘+Shift+L on a
  Mac) or "Next unseen chat" in the command palette opens the next such Chat. The
  keys can be changed in Settings.
- The Chat list and each live Chat record hold `unseenRun`: the id and the
  outcome (`completed` or `failed`) of the Chat's latest turn Run when it ended
  and the owner has not seen it. `PUT /api/v1/chats/:id/seen` with the `runId`
  that a client displayed marks it as seen while that Run is still the latest
  one. Runs that exist at the upgrade count as seen.
