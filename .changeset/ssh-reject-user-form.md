---
"api": patch
---

- A permission reject on an `ssh://` host written without a user or port now also refuses the locator with a user, a port, or an alias that resolves to that host. Before, `ssh://deploy@example.com/etc/shadow` escaped a reject written for `ssh://example.com/etc/`.
