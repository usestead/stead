---
"machine": patch
---

- Prove with Verus that the Machine daemon's text replacement finds every
  match, including overlapping ones, at the right offset. The daemon now
  depends on `vstd`, the Verus standard library. Results do not change.
