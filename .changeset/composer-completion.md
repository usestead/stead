---
"api": minor
"web": minor
---

- The composer completes commands and skills. `/` at the start of a message
  lists the commands of an existing Chat, and `$` lists the skills that the
  message can activate, with those of the Workspace marked. Tab or Enter inserts
  the highlighted entry and sends nothing. Enter on a complete name sends, and
  Escape closes the list without stopping a live Run. The list says when it could
  not read some skills.
- `GET /api/v1/commands` lists the commands that a message can run, with a name,
  an argument, a description, and an origin. The composer reads its list from
  there.
- `GET /api/v1/skills/mentions` lists the skills that a `$skill` mention can
  load, with a name, a description, and the origin `operator` or `workspace`.
  With `chatId` it includes the skills of the Chat's Workspace. `complete` is
  `false` when a source was not read to its end, for example because the Machine
  is offline.
- A `$skill` mention before inline code on the same line loads its skill. It was
  ignored, as in: use $pdf on `file`.
