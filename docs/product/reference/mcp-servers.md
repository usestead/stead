---
summary: "The MCP servers, logins, and Workspaces listed under Settings, MCP servers: what each state means, what each action changes, and what a login notice asks"
read_when:
  - you want to add an MCP server of your own to your Chats
  - a reply shows a card that asks you to connect a server
  - you need to know what Disconnect or Delete changes for your other servers
spec:
  - mcp-tools
  - mcp-oauth
  - owner-mcp-servers
configured_by: ../operator/mcp-tools.md
---

# Your MCP servers

Settings, MCP servers lists the remote MCP servers that you added, the logins
that Stead holds for you, and the Workspaces that use one of those logins. Only
you see them. Opening the page connects to no server.

## Your servers

**Add a server** asks for a name, an `https` address, and one kind of
authentication. The name starts the name of each tool, as in
`mcp__docs__search`. A name that the operator or you already use is refused.

- **Login (OAuth)**: you log in with **Connect**.
- **Header value**: Stead sends one header with each request to that address.
  You never see the value again. Leave it empty in an edit to keep it. A new
  origin or header name needs a new value.
- **None**: Stead sends no Credential.

A new or changed server applies to your next message, in every Chat of yours,
with or without a Workspace. A `read-only` Run uses none of your servers.
Whether a call needs a permission rule is a choice of the operator.

A server with a login shows one state:

| State       | Meaning                                                   |
| ----------- | --------------------------------------------------------- |
| Active      | Stead holds a login for this address.                     |
| Needs login | The login stopped working, or its encryption key is gone. |
| Not stored  | You have not logged in, or you disconnected the login.    |

The state is what Stead recorded, so a login that the server revoked can show
Active until a Run uses it.

**Connect** first shows the origin that receives the tokens, the host that
handles the login, and the scope. It warns when that host belongs to another
domain than the server. **Continue to login** then leaves Stead. **Delete**
removes the server and its header value, and keeps the login.

## Logins

Stead keeps one login for each server address and authorization server. Servers
with the same address share it, and so does a Workspace entry that you
confirmed. **Disconnect** deletes the login and asks the authorization server to
revoke it. Every server that used it is then Not stored, and each Workspace needs
a new confirmation. When the authorization server does not confirm the
revocation, a message says so.

A login can also show Key missing: the operator removed the key that encrypts
it. Log in again, or disconnect it.

## Workspace access

A Workspace can declare MCP servers of its own. One with OAuth uses your login
only after you confirm it for that Workspace root, from its card in the Chat.
Settings offers no confirmation. **Connect** starts a login again for that entry.
**Disconnect** removes this one server of the Workspace and keeps the login, so
another server with its own confirmation still uses it.

## Login notices

A Run continues without a server that needs a login, and its reply shows a card
that names the server. The card of a server from Settings links to this page.
The card of a Workspace entry offers Connect or Confirm in place. A server gets
a card once for each action it needs: a later reply has none while the same
action is still open. The assistant never sees the card.
