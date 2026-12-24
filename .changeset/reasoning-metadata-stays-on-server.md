---
"api": patch
---

- Chat history and Run event responses no longer carry the opaque provider data
  stored with reasoning. Long Chats with reasoning load less data, and later
  requests to the model still receive it.
