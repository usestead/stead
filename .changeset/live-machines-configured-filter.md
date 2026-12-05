---
"api": patch
---

- The live Machine push now carries only Machines the configuration lists, as `GET /api/v1/machines` does. A status row written for a removed Machine by a process on an older configuration, or any row while Machines are disabled, is no longer pushed to connected clients.
