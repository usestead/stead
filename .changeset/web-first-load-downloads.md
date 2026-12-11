---
"web": minor
---

- Pages download less before they respond. No font is preloaded: the
  default sans face is the system's, and every other family, the default
  mono face included, is fetched when the page first uses it. The command
  palette and Sentry code load apart from the page, and without
  `NEXT_PUBLIC_SENTRY_DSN` the browser loads no Sentry code. A font chosen in
  Appearance settings now appears a moment after the text on the first
  visit, until the browser has cached it.
