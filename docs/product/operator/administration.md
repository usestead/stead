---
summary: "Configure who can open Administration and use its organization editor"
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

For rollback, remove `adminUserIds` before you start the old API revision and
restore the matching web revision. The old schema rejects this key. Keep
Administration and organization editor traffic closed during rollback if the
old, broader access rules are not acceptable.
