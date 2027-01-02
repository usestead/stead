---
"api": minor
---

- `GET /api/v1/skills/mentions` lists the skills that a `$skill` mention can
  load, with a name, a description, and the origin `operator` or `workspace`.
  With `chatId` it includes the skills of the Chat's Workspace. `complete` is
  `false` when a source was not read to its end, for example because the Machine
  is offline.
- A `$skill` mention before inline code on the same line loads its skill. It was
  ignored, as in: use $pdf on `file`.
