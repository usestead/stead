---
"api": patch
---

- Deleting a Chat with many messages no longer scans every Run in the
  installation once per message, and reads of one kind of Run event no longer
  scan the whole event log of a long Run. The migration adds two indexes and
  blocks writes to `runs` and `run_events` while it builds them.
