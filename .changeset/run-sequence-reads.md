---
"api": patch
---

- A Run reads its latest event sequence from the database once per attempt
  instead of once for each model request and each tool call. A Run of ten steps
  with two tool calls each made 31 such reads and now makes one.
