---
summary: "Configure who can open Administration, use its organization editor, and read the reports of all users"
read_when:
  - you need to grant or remove Administration access
  - you are upgrading an installation that uses Administration
---

# Administration access

Set `adminUserIds` in `stead.config.jsonc` before you deploy the new API and
web revisions. An empty or absent list closes Administration to all users:

```jsonc
{
  "adminUserIds": ["paste-the-internal-user-id-here"],
}
```

Find the `id` in the user's authenticated `GET /auth/v1/me` response. The user
can inspect that response in the browser's Network panel after signing in.
Copy the `id` exactly. Do not copy the email address, login name, or session ID.
Do not share the session cookie or bearer token.

For an upgrade or a removal, take the old API replicas out of service and
let in-flight requests finish. Reopen protected traffic only after every
serving API replica uses the intended list and the web and API revisions
match. Check `/admin` with one listed user and one unlisted user.

If nobody can open `/admin`, correct the list in the operator configuration
and restart the API replicas. You do not need to revoke existing sessions.
Organization roles still control which rows a listed user can access or change.
Reports are the exception.

## Reports of all users

**Administration → Reports** lists what the assistant
[reported](../reference/tools/report.md) about Stead in the Chats of every
user, newest first, with a count and filter for each type. `GET /api/v1/administration/reports`
returns the same list. Each report shows its owner's name and email, the Chat
and Run ids, the model, and the Stead version. It never shows a Chat title or
a message, and only the owner can delete it.

The assistant writes the description during a user's Chat, so it can repeat
something from that Chat. Tell your users that listed administrators read
reports. To record none, set `tools.permissions.report` to `false`; reports
that already exist stay until their owners delete them or their Chats.

## Rollback

For rollback, remove `adminUserIds` before you start the old API revision and
restore the matching web revision. The old schema rejects this key. Keep
Administration and organization editor traffic closed during rollback if the
old, broader access rules are not acceptable.
