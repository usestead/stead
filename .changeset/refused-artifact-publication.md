---
"api": patch
---

- A tool result whose artifact locator the `read` permission group refuses is
  no longer stored. Before, the result said the full output was not stored,
  but `read("artifact://")` still listed the artifact.
