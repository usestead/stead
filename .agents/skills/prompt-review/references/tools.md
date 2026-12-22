# Review tool guidance

For cross-tool advice alone, use the catalog check. For descriptions, start
with the schema before reading the prose. Validate every worked call.

## Compare a description with the schema

1. Capture the advertised name and resolved JSON schema, including field
   descriptions, required fields and restrictions on extra properties. Hide the
   tool description, its summary, headings and examples. If you already saw it,
   cite the schema field that supports each inference. Treat everything else as
   a guess.
2. From those inputs alone, try a common call and a boundary case. Predict the
   default, result and next action. Compare them with the executor and the
   rendered description. For every instruction, identify the schema evidence,
   the extra decision it teaches, or the contradiction it introduces.
3. Consider cutting a repeated type or range only after checking its history.
   Keep choices the schema leaves open: routing, omitted defaults, cross-field
   rules, locator and selector grammar, side effects, result limits and recovery.
   A correct guess about a Stead-specific locator is not schema evidence.
4. Lead with when to choose the tool. Show a valid call for tricky syntax. For
   a known failure, pair the result with what the model should do next. Omit
   internal retries and parsing details that cannot change that action.

## Check the catalog

Render the default Chat prompt and the affected descriptions with the same
`admittedToolIds`. Start with the full catalog, remove each tool the advice
depends on in turn, then check the smallest usable catalog and the system
prompt without tools.

Compare `search` plus `read` with `search` alone. Gate the recommendation to
open a result on `tools.read`. Both versions must still say that excerpts are
bounded and untrusted. Check the surrounding sentences after each removal.
Admission permits a recommendation. Code still checks permission for each call.

## Validate calls and recovery

Extract the examples from the rendered text. Assert the expected count so a
missing example fails the test. For each complete native call:

1. Parse the arguments and validate them against the advertised schema, including
   `withToolIntent` where applicable.
2. Apply `splitToolIntent` and validate the remaining input against the executor
   schema. In `apps/api/src/prompts/chat-default.test.ts`, dropping `i` from a
   `search` example breaks the first check but passes the second.

Exercise the affected result paths with synthetic results. A truncated read
needs its continuation. A denied call must stop rather than switch tools to
bypass the denial. After an `outcome_unknown` mutation, inspect the current
state before considering another write. If inspection is unavailable, report
the uncertainty.

```sh
pnpm --filter api test src/prompts/chat-default.test.ts src/prompts/tool-descriptions.test.ts src/tools/tool-intent.test.ts
```
