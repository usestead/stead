---
"api": patch
---

- Reads of a Chat's messages, a Run's events, and the chat list fetch only the
  columns and message parts they use. Long Chats, long Runs, and large tool
  results load with far less database traffic.
