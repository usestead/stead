---
"api": patch
---

- Compute chat-list previews only for the chats the list returns, and keep PostgreSQL JIT off for that read transaction so the indexed per-chat lookups stay fast.
