---
"api": minor
---

- Store one quiet-hours window for each owner, in 15-minute steps, with `GET`, `PUT`, and `DELETE` on `/api/v1/me/quiet-hours`. The window is private to its owner and never reaches model context. The web client does not read it yet.
