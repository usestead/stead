---
"api": patch
---

- Closing a stdio Machine connection no longer risks crashing the process. The connection now tears down its stream before the child process's end-of-stream can half-close it while an RPC is still in flight.
