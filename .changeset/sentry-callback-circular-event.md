---
"web": patch
---

- Keep the Sentry callback privacy hooks from throwing on events, breadcrumbs, and transactions that contain circular values or cannot be serialized. Callback URLs in circular data are still scrubbed or dropped.
