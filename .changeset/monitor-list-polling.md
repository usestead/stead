---
"web": patch
---

- An idle Chat no longer requests its monitors every four seconds when it has none that can change. The list still updates every four seconds during a Run and while a monitor is active, and once when a settled monitor expires.
