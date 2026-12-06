---
"api": minor
"web": minor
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
- The registration and password pages count the characters still needed to
  15, rate the new password with a strength bar that loads on first focus, and
  show a rule rejection at the password field. A banner over every signed-in
  page warns after a sign-in with a weak password until it is changed. Session
  rows lead with the device, show raw User-Agent values in a details area, and
  the password page shows Settings › Account & security › Change password.
