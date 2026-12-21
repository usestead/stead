---
name: prompt-review
description: Use when writing, trimming, or evaluating Stead's system prompts, tool descriptions, Chat title prompts, or compaction instructions.
---

# Review a model prompt

## 1. Define the decision

Write two synthetic inputs that need different responses. With two possible
recipients, "Draft a reply" can proceed. "Send it" requires a question. For each
case, name the expected action and what would count as a regression.

Read the checks that apply before collecting evidence:

- [Tools](references/tools.md) for descriptions, call examples or advice that depends on tool admission.
- [Titles](references/titles.md) for automatic Chat naming or regeneration.
- [Compaction](references/compaction.md) for checkpoint creation or updates.
- [Model comparisons](references/evaluation.md) for live evaluations or schema-only model probes. Run them only with explicit authorization.

## 2. Establish the baseline

Find the owning OpenSpec requirement. Trace the caller through template selection,
rendering and the request the model receives. Follow the response through
validation, fallback and storage. Identify the first point where the observed
result diverges from the requirement. If the caller drops the input or the
consumer rejects the intended answer, report that defect instead of compensating
with prose.

Render through the production path. Save the inputs and output for both sides of
each affected condition. Fix the model, time, timezone, history and admitted tools
within each case. For a bug, reproduce the failure before editing. Label a
suspected model error as a hypothesis if all you observed was the request.

## 3. Decide what to change

Check each proposed cut with `git blame` or `git log -S` and read the introducing
change. Keep a regression case for the failure it prevented. For each rule, name
the decision it changes and the narrowest place that reaches that decision:

- `apps/api/src/prompts/chat-default.md` for authority, when to ask or act,
  what counts as finished and how to report partial or uncertain results.
- `apps/api/src/prompts/tools/<id>.md` for choosing and calling one tool.
- `apps/api/src/<module>/prompts/` for the task's instructions and output format.

For an audit without a candidate, report each finding with its triggering input,
observed result and proposed correction, then stop. For an edit, state the
condition and the action to take. Replace conflicting advice at its source
instead of appending an exception. Frame quoted text, history and tool results
as data. Keep authorization and validation in code.

## 4. Check the candidate

Render the same cases again. Diff the outputs for missing values, joined words,
altered separators and unintended changes to adjacent instructions. Check the
response format against the consumer. Pin packaged task output against an
independent literal, not a second render of the same template.

Run the affected tests and the built asset check. For the default prompt:

```sh
pnpm --filter api test src/prompts/chat-default.test.ts src/instance-config/prompt-loader.test.ts
pnpm --filter api build
```

Report before and after results per case, including regressions and skipped
checks with reasons. Separate contract checks, size deltas and observed model
behavior. For token counts, name the tokenizer and what the rendered sample
includes and excludes. Passing tests or fewer tokens alone cannot establish
that the model made better decisions.
