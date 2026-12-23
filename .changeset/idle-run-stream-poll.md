---
"api": patch
---

- An open Run stream uses one database transaction per poll while the Run is
  quiet, instead of two, and reads only the Run's status.
