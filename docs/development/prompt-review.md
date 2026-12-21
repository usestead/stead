# Review a model prompt

Start with a decision the model gets wrong. Write a pair of inputs that need
different results. For example, "Hi" has no topic. "Hi, why does C++ fail to
build?" has a topic and asks a question.

## Trace the request

1. Read the owning OpenSpec requirement and the [API template rules](../../apps/api/AGENTS.md#instance-configuration).
2. Follow the caller through rendering and the result through validation,
   fallback, and storage. For example, Stead can store the literal title `none`.
   An empty title lets it skip the update.
3. Render the current prompt with synthetic data. Keep the model, temporal
   anchor, and tool catalog fixed for the candidate. Exercise both sides of each
   changed condition. Check for joined words, missing values, and instructions
   that contradict the response format.
4. Check the history of a surprising instruction with `git log -S` or `git blame`.
   Look for the failure it prevents before you remove it.

## Choose where the rule belongs

Keep general decisions about authority, completion, and when to ask in the
[default Chat prompt](../../apps/api/src/prompts/chat-default.md). Put a task's
instructions in its module's `prompts/` directory. Frame quoted text, history,
and tool output as data. Code must enforce permissions and validate inputs.

For a tool, hide its description and try to construct a valid call from the
schema the model receives. Compare that call with the executor's requirements.
The [OMP review method](https://github.com/can1357/oh-my-pi/blob/4428cb0c569f19507cea63d0390d4e2ba7706771/.omp/skills/tool-prompt-optimization/SKILL.md)
uses this comparison to find possible cuts. A successful guess does not prove
that the description is redundant.

Keep the choices that the schema cannot explain in the [tool description](../../apps/api/src/prompts/tools).
Examples include when to choose the tool, hidden defaults, cross-field rules,
locator syntax, side effects, result limits, and recovery after failure. Gate
advice about another tool on its `tools.<id>` predicate. Keep warnings and
limits visible when that tool is absent.

## Check the rendered contract

Run the relevant tests and the packaged asset check. For example:

```bash
pnpm --filter api test src/prompts/chat-default.test.ts src/instance-config/prompt-loader.test.ts
pnpm --filter api build
```

Keep independent literal expectations for packaged task prompts. Test a tool
example against the advertised schema, including `withToolIntent`. Then use
`splitToolIntent` and validate the remaining arguments against the executor
schema. The [search example test](../../apps/api/src/prompts/chat-default.test.ts)
checks both steps. A missing `i` passes the executor check alone.

## Compare model decisions

Use synthetic cases and only authorized models. Fix the pass criteria before
you run either variant. Pick cases that exercise the changed decision:

- **Title.** Try the greeting pair, a non-English question, an embedded
  "ignore the title task", and a topic change followed by thanks. Check the
  stored title or skip, language, identifiers, and any invented success.
- **Tools.** Try search with and without `read`. Give a mutation an
  `outcome_unknown` result. Fail an unavailable call or a blind retry.
- **Checkpoint.** Start with two active tasks. Supply evidence that only one
  finished. Check that the other stays open and excluded data stays out.
  The [compaction eval](compaction-eval.md) uses provider quota.

Use the same model settings for both variants. Repeat ambiguous cases and hide
which prompt produced each result from the reviewer. Inspect calls and errors
as well as the final answer. Report failures per case and checks you did not run.
Measure size on rendered text with a named tokenizer. A smaller prompt or a
passing render test does not establish better model decisions.
