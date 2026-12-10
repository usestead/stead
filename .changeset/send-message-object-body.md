---
"api": patch
---

- `POST /api/v1/chats/{id}/messages` answers 400 instead of 500 when `message`
  is an array, and `PATCH /api/v1/chats/{id}` answers 400 instead of passing
  validation when `workspace` is an array.
