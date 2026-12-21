---
name: prompt-review
description: Use when writing, trimming, or evaluating Stead's system prompts, tool descriptions, Chat title prompts, or compaction instructions.
---

# Review a model prompt

Follow [the prompt review procedure](../../../docs/development/prompt-review.md).
Start with a failing decision and a contrast case that must still work. Trace both
through rendering and the code that consumes the result before editing the prompt.

For tool descriptions, check examples against both the advertised and executor
schemas. Render with and without each tool the advice depends on.

Report contract checks, rendered token deltas, and model results separately.
Use synthetic cases. Run live comparisons only with authorization. State which
checks you skipped and why.
