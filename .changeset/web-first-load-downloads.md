---
"web": minor
---

- Pages download less before they respond. Only the default font is
  preloaded, and the command palette and Sentry code load apart from the
  page. Without `NEXT_PUBLIC_SENTRY_DSN` the browser loads no Sentry code. A
  font chosen in Appearance settings now appears a moment after the text on
  the first visit, until the browser has cached it.
