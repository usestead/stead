## Context

See [proposal.md](proposal.md). The pieces this change builds on:

- `chat_links` (`apps/api/src/db/schema/chat-links.ts`) is the nearest table: Chat-owned, written by
  a tool, with a composite foreign key to `chats(id, owner_user_id)` and forced RLS.
- `apps/api/src/tools/link.ts` is the nearest tool: it writes one row, is `read_only`, and finishes
  on interrupt.
- `runs.model_id` holds the model of the current segment; a model switch updates it.
- `ToolContext` already carries `runId`, `toolCallId`, `userId`, `chatId`, `productUserAgent`, and
  `configuredCredentials`, all set by the worker.
- `machines_status` shows a second policy that a transaction-local setting admits
  (`app.machines_system`).
- `AdministrationAccessGuard` checks `adminUserIds` on each request.
- The web opens a Chat at a message with `/chat/<id>#msg-<sequence>`.

**Prior art.** [OMP's `report_issue`](https://github.com/can1357/oh-my-pi/blob/81f4b5a834ee9fa9eb8c17b1489f5910d0c891f0/packages/coding-agent/src/tools/report-tool-issue.ts)
takes one string, `<tool>: <description>`, and records the model, the version, and the provenance
of the tool in SQLite. It never throws from the tool. Most of its code serves a consent dialog and
a push to a remote collector, with redaction rules for data that leaves the machine. Stead keeps
the capture half. A closed `type` replaces the parsed `<tool>:` prefix, because reports here also
cover configuration, context, and injection. Claude Code's `SendFeedback` only drafts, for a person
to submit; it has no local list.

## Decisions

### D1. One table, filled by the Run

```text
reports(
  id uuid pk,                     -- UUIDv7, so id order is time order
  owner_user_id text not null,
  chat_id uuid not null,
  run_id uuid not null,
  message_id uuid,                -- runs.message_id when the report was written
  tool_call_id text not null,
  type text not null,             -- closed set, with a check
  description text not null,      -- 1 to 2000 characters, with a check
  model_id text not null,         -- runs.model_id when the report was written
  stead_version text not null,
  created_at timestamptz not null default now(),
  fk (chat_id, owner_user_id) -> chats(id, owner_user_id) on delete cascade
)
```

The insert copies `runs.model_id` and `runs.message_id` in the same transaction. Both must be
copied, because a model switch changes the first and every steer moves the second to the new message.
`run_id` and `message_id` have no foreign key, as in `chat_links`; the Chat cascade already removes
the row with its Run and messages. The check on `description` is a backstop; the tool validates first.

**Alternative:** derive the list from `run_events`, which already hold every tool call. Rejected: an
installation-wide list would scan every event of every owner, a delete would have to edit an
append-only stream, and the Administration policy would open the whole event table.

### D2. The tool takes a type and a description

`report({ type, description })`. Each further field was considered and cut:

- **severity**: a model-chosen severity is not comparable between models, and nothing reads it yet.
- **expected, observed, workaround**: the prompt asks for them inside the description.
- **evidence references**: each kind needs its own validation, and the Run link already leads to the
  recorded calls.

`read_only` classification and `finish` on interrupt follow `link` and `monitor`: the call changes
no file, process, or external system. A `read-only` Run therefore admits it, which matters because
suspected injection is most likely in a Run that reads untrusted content.

### D3. Bounds

The write locks the Chat row, as `ChatLinkStore` does, counts the reports of the Run, and refuses
the 21st with `limit`. `(run_id, tool_call_id)` is not unique: some providers number tool calls per
response, so a second report can carry the ID of the first, and it must not be lost. The lock
order is `chats` only, then an unlocked read of `runs`, so it forms no cycle with a send or a Chat
delete.

A queue redelivery restarts the tool loop with new tool call ids, so it can record the same
observation again. The per-Run limit bounds that. Text comparison would not help, because the model
words the second report differently.

`redactProtectedString` runs with the configured credentials before the insert. A redaction marker
can be longer than the value it replaces, so the redacted text is cut to 2,000 characters.
It knows only values from the instance configuration. It cannot find an owner's own secret, so the
prompt also forbids secrets (R1).

### D4. Failure never ends the Run

The runner turns a throw from `execute` into an error result, so a database failure reaches the
model as a failed call. A refused call never returns an id. The tool's own refusals are `limit` and
`not_found`, the second for a Chat deleted during the Run.

### D5. Administration reads through a SELECT-only policy

```sql
CREATE POLICY reports_administration_read ON reports FOR SELECT
  USING (current_setting('app.reports_administration', true) = '1'
    AND coalesce(current_setting('app.current_user_id', true), '') = '');
```

`ReportsService.listAll` alone sets the marker, transaction-local, with an empty tenant identity
(`runAsPublic`), behind `AdministrationAccessGuard`. The policy requires that empty identity, so
the marker cannot widen an owner's transaction, and a source test pins the one file that sets it. The
policy grants no write. It joins `users`,
which has no RLS, for the owner's name and email. It cannot join `chats`: with no tenant identity
the only visible Chats are public ones, so the query selects no Chat column at all.

**Alternative:** a `SECURITY DEFINER` function owned by `app_rls`. Rejected: `db/AGENTS.md` P3 limits
those to identifiers, timestamps, and counts, and this read returns text.
**Alternative:** `runAs` once per owner. Rejected: it cannot page across owners.

### D6. Routes

| Route                                | Guard          | Returns                                                |
| ------------------------------------ | -------------- | ------------------------------------------------------ |
| `GET /api/v1/reports`                | session        | the owner's page, with Chat title and message sequence |
| `DELETE /api/v1/reports/:id`         | session        | `204`, or `404` for an absent or foreign report        |
| `GET /api/v1/administration/reports` | administration | the page over all owners, with owner name and email    |

Both lists take `type`, `before`, and `limit`, and return `{ items, nextCursor, counts }` with the
last id as the cursor, as `GET /api/v1/media` does. `counts` has one entry for each type that has
reports, over the whole list and not only the filtered page. The page then offers only useful
filters and can say how much is loaded. An id cursor stays valid when the owner deletes the row
it names. The two responses are separate DTOs, so a field added for the owner does not reach
Administration by accident.

The message sequence comes from the report's `message_id`. It is null when that message is gone, and
the link then opens the Chat.

### D7. Pages

One shared list component renders both pages. A row shows the start of the description, the type, the
source, and the age. Its details open in place: the full text, the time, the model, and the version.
The source is the Chat in Settings and the owner in Administration, which also shows the ids. The description is plain text in both: no Markdown, no link detection, no image.
Text from a hostile page must not become a clickable link in an administrator's session.

## Risks / Trade-offs

- **[R1] A description can contain private content of another owner's Chat.** → The limits in the
  proposal. The prompt is guidance, not a control; this is an accepted risk in the threat model.
- **[R2] A prompt-injected Run can write false reports or fill its limit.** → A report is data. It
  authorizes nothing, enters the context of no other Chat, and renders inertly. Both pages call it an
  observation of the assistant, not a verified incident.
- **[R3] Any code that sets the marker reads all reports.** → Same trust as `app.current_user_id`.
  One service sets it, the policy is SELECT-only, and a test proves that an owner transaction
  without the marker sees no foreign row.
- **[R4] The model reports too much or too little.** → The prompt limits it to unexpected behavior.
  Quality is unmeasured until real reports exist.

## Migration Plan

Two additive migrations: one creates the table and its owner policy, the other adds the Administration policy. No backfill. Rollback drops the table.
