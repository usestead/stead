---
"api": patch
---

- Stop the embedding sweep from sending requests for every waiting Chat while the embedding server is down. Each 5-minute sweep now sends one test request and queues the waiting Chats only when the server answers. The `search-reindex` worker group therefore needs network access to the embedding server.
