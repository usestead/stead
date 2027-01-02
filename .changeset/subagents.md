---
"api": minor
"web": minor
---

- A Run can delegate work with the new `task` tool. It creates a subagent: a
  Chat of the same owner that starts on the prompt at once, in the same Project
  and Workspace, while the Run continues. The final reply of the subagent returns
  to the Chat that created it, and a notice returns when it fails. `read` and
  `write` on its `chat://` locator inspect it and give it more work.
- A subagent has no more authority than the Run that created it, until the owner
  sends a message there. It cannot create subagents. `runs.maxLiveSubagents`
  limits how many work for one Chat at a time, 8 by default, and each one counts
  on the write chain. `defaults.subagentSelector` gives subagents a model of
  their own.
- `stop` also takes the `chat://` locator of a subagent and ends its Run, unless
  the owner started that Run. `GET /api/v1/chats/:chatId/subagents` lists the
  subagents of a Chat with their state, the Chat response names the creator in
  `spawnedByChatId`, and `delegated` on a Run response marks work of a subagent.
- Session details have a Subagents section: each row shows the state of a
  subagent and opens it, and the page of a subagent links back to its creator. The
  transcript shows each delegated task with its prompt and that link.
- Delegated work raises no "Reply ready" notice. The Chat that created the
  subagent gets the result.
- The Chat list, `chat://`, date listings, the recency digest, and a search of
  all Chats leave subagents out while the Chat that created them exists.
- **Operators:** the migration needs Postgres 15 or later. To allow the tool in
  the `default` permission mode, add a `task` group to `tools.permissions`, as the
  example configuration does. See
  [subagents](../docs/product/operator/subagents.md).
