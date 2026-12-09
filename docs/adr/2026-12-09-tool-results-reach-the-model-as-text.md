---
status: accepted
---

# Tool results reach the model as text

A tool result is stored as structured data and reaches the model as plain
text. The stored part keeps every field the owner UI, replay, and artifacts
need, including `display` data the model never sees. One rendering function
turns it into the text the model reads, and the result cap is measured on that
text. Only image, PDF, and skill-catalog results keep a JSON form. The shipped
rules are in the
[`tool-result-rendering` capability](../../openspec/specs/tool-result-rendering/spec.md).

We chose text because JSON makes the model pay for quoting and escaping, and
for decoding source text before it can reuse it. When
[tool-result-model-text](../../openspec/changes/archive/2026-10-31-tool-result-model-text/proposal.md)
replaced JSON results, a 40-line `read` cost 31% fewer tokens, an `edit` cost
61% fewer, and a four-passage `grep` cost 25% fewer. None of the harnesses we
surveyed hands the model a structured result document.

## Considered options

- JSON results, the default of most model SDKs. Rejected for the token cost
  above and because escaped source text is harder for the model to quote back
  into an edit.
- Text without a stored structure. Rejected because the owner UI, replay,
  rerank cards, and artifacts need fields the model does not.

## Consequences

A new result field needs a text template in `tool-result-rendering` before it
ships. The template states what the model sees and what it omits when the
field adds nothing. For example, a `search` corpus item names its engines only
when more than one engine searched its scope. A tool that renders structured
data as quoted text bypasses the token saving and should fail review against
this record.
