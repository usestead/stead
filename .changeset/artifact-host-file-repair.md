---
"api": patch
---

- Write the output of a finished `bash` job as host files when the job settles, so the next attempt of the Chat no longer reads every settled output back from Postgres before its first model request.
- Restore missing artifact host files in reads bounded by size instead of one transaction for each file, so the first attempt after `$TMPDIR` is lost starts sooner in a Chat with many artifacts.
- Repair a changed or missing artifact host file before each `bash` command on the Stead host again, not only at the start of an attempt.
