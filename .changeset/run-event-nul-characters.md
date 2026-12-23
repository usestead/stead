---
"api": patch
---

- A Run no longer fails when tool output, model text, or tool arguments contain a NUL character or an unpaired Unicode surrogate, and a `wait` for such output resumes. The Run's recorded events show U+FFFD in place of each one.
