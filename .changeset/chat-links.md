---
"api": minor
---

- The assistant can link a GitHub pull request to its Chat with `link`, and remove the link with `unlink`. A Chat holds at most 50 links, an archived Chat refuses changes, and a link sends no GitHub request. Both tools are read-only for permission modes. An existing installation adds `"link": { "allow": true }` and `"unlink": { "allow": true }` to `tools.permissions`, or the calls are rejected.
