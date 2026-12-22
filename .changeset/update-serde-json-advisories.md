---
"machine": patch
---

- Update `serde_json` from 1.0.154 to 1.0.157 for RUSTSEC-2026-0649,
  RUSTSEC-2026-0650, and RUSTSEC-2026-0659, and `serde`, `serde_core`, and
  `serde_derive` from the yanked 1.0.229 to 1.0.230. The daemon used none of
  the affected code paths.
