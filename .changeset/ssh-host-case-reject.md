---
"api": patch
---

- A permission reject on an `ssh://` host now matches every capitalization of the host name. Before, `ssh://Example.COM/etc/shadow` escaped a reject written for `ssh://example.com/etc/`.
