---
"api": minor
---

- The Chat list and each live Chat record hold `unseenRun`: the id and the
  outcome (`completed` or `failed`) of the Chat's latest turn Run when it ended
  and the owner has not seen it. `PUT /api/v1/chats/:id/seen` with the `runId`
  that a client displayed marks it as seen while that Run is still the latest one,
  and every connected device receives the change. Runs that exist at the upgrade count as seen.
