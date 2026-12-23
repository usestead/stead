---
"api": patch
---

- A Run no longer fails when tool output, model text, or tool arguments contain a NUL character or an unpaired Unicode surrogate, and a `wait` for such output resumes. The Run's recorded events show U+FFFD in place of each one.
- A Run whose provider error contains one of these characters now fails with that error instead of retrying until it expires.
- A `bash` command with a NUL character is refused as `invalid_input` instead of `outcome_unknown`, and a NUL in the call's intent no longer stops the command. A generated Chat title with a NUL is stored instead of generated again on each turn.
