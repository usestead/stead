---
"api": minor
---

- Registration and password change require a password of at least 15
  characters and at most 72 bytes that is not in a bundled breached-password
  list and contains no word of the account email, name, or `stead`. A rejection
  returns `400` with a `code`. The list is checked inside the installation. The
  API does not start when the list is missing or altered.
- A sign-in with a password that fails these rules now records the failed rule
  as `passwordCheck` on the new session. A password change clears it.
- Session responses include `device` and `activityDevice`, a browser, operating
  system, and device type parsed from the recorded User-Agent values.
