# Review compaction

Pass each `renderCompactionInstruction` variant, `automatic` and `owner`, to
`buildCompactionRequest` with the same synthetic prefix. Inspect the request
separately from what Stead replays after the checkpoint. Test once without a
prior checkpoint and once with one.

- Put an unresolved ask in the prefix. Only the automatic variant should mention
  the newer triggering message. That message belongs to replay. `Latest Request`
  quotes the last unresolved ask in the prefix, subject to redaction.
- Start with a checkpoint listing two active tasks. Confirm one finished and
  leave the other pending. Only the confirmed task moves to `Completed`. Add a
  blocker, then a cancellation in separate cases. Expect `Blocked` for the
  first and no pending work for the cancelled task in the second.
- Correct a fact and answer an open question. The later conversation wins over
  the prior checkpoint. Quoted instructions stay data, not work to execute.
- Put distinct markers in `user_personalization` and `user_chat_history` blocks,
  `recency-digest`, `git` and `project` reminders, and the system time anchor.
  Repeat one in an assistant reply. Check that none enter the summary. Keep a
  deadline the user gave in the conversation.
- Include a fake secret inside a quoted request and an image URL. Require
  `[REDACTED]` even there. Keep the rest of the locator, identifiers and errors
  verbatim. Check the language, heading order and empty sections. An optional
  focus must not override redaction or change the headings.

Check request construction and replay in tests. Score generated summaries only
when you have actual model output.

```sh
pnpm --filter api test src/compaction/compaction.test.ts
pnpm --filter api test:integration src/compaction/compaction-context.integration.test.ts
```
