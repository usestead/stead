---
"api": patch
---

- Deleting a Chat with many stored command outputs no longer scans every
  `bash` job in the installation once per output, and the start of a Run no
  longer scans every delivery. The migration adds three indexes and blocks
  writes to `chat_jobs`, `chat_deliveries`, and `bash_monitor_cursors` while it
  builds them.
