---
"api": patch
---

- Write the output of a finished `bash` job as host files when the job settles, so the next attempt of the Chat no longer reads every settled output back from Postgres before its first model request.
