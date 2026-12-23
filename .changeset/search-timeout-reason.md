---
"api": patch
---

- `search` reports `timed_out` for a scope whose database query reached its
  time limit, instead of `producer_error`. The words in the search no longer
  affect the reported reason.
