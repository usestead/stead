---
"api": patch
---

- Stopping a background job right as it starts now stops it. Before, a stop sent before the Machine had created the job could be ignored for up to 10 minutes, and the command kept running.
