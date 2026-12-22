---
summary: "MCP servers: remote HTTP and stdio configuration, Workspace MCP, and deployment"
read_when:
  - you are configuring mcpServers, how MCP tools are offered, or their permission groups
  - you are deploying or troubleshooting MCP discovery and availability
behavior:
  - ../reference/tools/mcp-tools.md
  - ../reference/mcp-servers.md
---

# MCP tools

Stead connects to operator-managed MCP servers and offers the tools of each
configured server, and their calls pass per-tool permissions. Put `mcpServers` in the instance
configuration named in the [operator index](index.md#operator).
Configuration is restart-applied, and every API/worker process owns its clients
and sessions.

## Configure remote HTTP

```jsonc
{
  "mcpServers": {
    "web": {
      "type": "streamable-http",
      "url": "https://search.example.com/mcp",
      "headers": { "Authorization": "Bearer {env:SEARCH_MCP_TOKEN}" },
    },
  },
  "tools": {
    "permissions": { "mcp__web__search": { "allow": true } },
  },
}
```

Remote entries are `{ type, url, headers? }`; `http` and `streamable-http` are
aliases. URLs must be absolute HTTP(S) without userinfo. Unknown fields and
transport-owned header overrides fail startup. Use interpolated headers for
credentials. Config and secrets must match every process after
restart; accepted Runs retain their bound declarations. Protected header
values and session IDs remain transport-only and never enter model input,
receipts, persistence, errors, or logs.

Stead redacts a remote server's protected values from its declarations, call
arguments, results, and errors: every `{env:…}`/`{path:…}` substitution in
`url` and `headers`, the whole value of an `Authorization`,
`Proxy-Authorization`, or `Cookie` header even when literal, and the session
ID. Other literal header values, such as `"X-MCP-Readonly": "true"`, are not
secrets and are not redacted; protected values match as substrings, so
protecting `true` would rewrite every `true` in tool results. Interpolate any
secret carried in another header.

## Configure local stdio

```jsonc
{
  "mcpServers": {
    "github": {
      "type": "stdio",
      "command": "docker",
      "args": ["run", "-i", "--rm", "--init", "-e", "GITHUB_TOKEN", "image"],
      "env": { "GITHUB_TOKEN": "{env:GITHUB_MCP_PAT}" },
    },
  },
  "tools": {
    "allowed": ["mcp__github__search_issues"],
    "permissions": { "mcp__github__search_issues": { "allow": true } },
  },
}
```

Stdio entries are `{ type, command, args?, env?, cwd? }`. No shell parses the
command or args. The child receives only the MCP SDK's small POSIX base env plus
declared `env`; Stead's provider/database secrets do not pass through.

Interpolation marks only substituted values as protected. Therefore:

- Interpolate credentials, not low-entropy programs or paths; substring
  redaction may otherwise refuse valid calls and corrupt diagnostics.
- Never inline credentials; literals are not protected.
- Put credentials in `env`, not args visible in `/proc/<pid>/cmdline`.

Set `cwd` when the server uses relative paths. Pin binaries/images, prefer a
direct binary or `docker run --init --rm` over `npx`, and ensure first launch
finishes within 30 seconds.

Stdio runs unsandboxed as the Stead user with its filesystem/network access.
Stderr is captured, bounded, sanitized, and attributed to the server. Every
remote response/SSE event and stdio message is capped at 1 MiB before parsing;
excess stops the local server. Stead signals only the process it launched and
cannot guarantee cleanup of grandchildren. Treat configuration as installing
host software.

## Workspace MCP

A bound Workspace's Machine loads its MCP configuration from `<root>/.mcp.json`
and `<root>/.stead/mcp.json`. Each file accepts either a top-level `mcpServers`
named map or a bare named map. The `.stead/mcp.json` map is applied second:
an entry there replaces the entry with the same server name from `.mcp.json`,
while entries with other names from both files remain available.

Workspace entries use the portable server shape:

```jsonc
{
  "mcpServers": {
    "repo": {
      "command": "node",
      "args": ["tools/mcp-server.mjs"],
      "cwd": "tools",
      "env": { "REPO_TOKEN": "{env:REPO_MCP_TOKEN}" },
    },
    "search": {
      "type": "streamable-http",
      "url": "https://search.example.com/mcp",
      "headers": { "Authorization": "Bearer {env:SEARCH_MCP_TOKEN}" },
    },
  },
}
```

An entry with `command` and no `type` is stdio; `type: "stdio"` is also
accepted. `type: "http"` and `type: "streamable-http"` select the remote
Streamable HTTP transport. Stdio entries may set ordered `args`, declared
`env`, and `cwd`; an omitted `cwd` defaults to the Workspace root and a
relative `cwd` is resolved from that root. The child receives only the MCP
SDK's fixed base environment plus the entry's declared values. Commands and
arguments are passed directly and are never shell-interpreted.

### Interpolation and redaction

Workspace string values support `${VAR}`, `${VAR:-default}`, `{env:VAR}`, and
`{path:LOCATION}`. Resolution runs on the Workspace's Machine: the daemon
interpolates against its own environment and filesystem, the host Machine
included. A relative `{path:...}` location is resolved from the Workspace
root. An absolute location is used as written. `${VAR:-default}` uses its
literal default when the variable is unset or empty. Resolution is
single-pass: a resolved value is not scanned again for interpolation.

The host daemon child receives only a base environment, described under
[Machines](machines.md#the-host-machine). A host Workspace declaration that
reads a variable only the worker defines therefore leaves that server
unavailable with the unset-variable diagnostic. Set the variable in the
daemon's environment, for example in a wrapper script named by
`STEAD_MACHINE_COMMAND`. A remote Machine never receives a hub value at all.

That host boundary covers variables, not files. The host daemon runs as the
worker's OS user, so an absolute `{path:...}` location can read any file that
user can read — worker credential files and `.env.local` included — and a stdio
server it starts can read the worker's `/proc/<pid>/environ`. Run the daemon as
a separate OS user through the `STEAD_MACHINE_COMMAND` wrapper when hub
credentials must stay out of host Workspaces; that user still needs the
registered roots and the files its Workspaces use.

`{{` is not an escape in Workspace files: `--template={{name}}` remains
verbatim.

An unset variable without a default or an unreadable file makes only that
server unavailable. Its safe diagnostic names the variable or file location,
never the resolved value. A malformed file is unavailable as a file rather
than partially admitted; an invalid server name or entry, or an unsupported
transport, makes that server unavailable. Workspace entry still succeeds and
reports each server's state; unavailable servers contribute no callable tools.

Protected values are tracked per Workspace server. Every non-empty remote URL
interpolation substitution and remote header interpolation substitution is
protected, except a literal supplied only as a header's `${VAR:-default}`
fallback. The whole value of an `Authorization`, `Proxy-Authorization`, or
`Cookie` header is protected, whether literal or interpolated; other literal
header values are not. Resolved interpolation substitutions in stdio
`command`, `args`, `env`, and `cwd` are protected. A literal supplied only as
a `${VAR:-default}` fallback is excluded in stdio `command`, `args`, and `env`;
the fallback in `cwd` remains protected. A literal stdio `env` value is not
protected merely because it is literal. Stead redacts protected values from
that server's declarations, call arguments and results, diagnostics, entry
result, receipts, persisted errors, and model-facing content. This is a
per-server guarantee: another tool that independently reads the same source
is outside it. A value placed in a stdio command or argument still exists in
the child argv and may be visible through `/proc/<pid>/cmdline`; put
credentials in `env` instead.

Entering a Workspace is the trust decision for reading and starting its MCP
configuration, including later client starts; there is no separate per-server
permission check. This is an audited-repository boundary: repository config
may read the executing Machine's environment and files, and stdio servers run
unsandboxed as that Machine's OS user. Allowing entry to a directory
where any offered tool can write — `bash`, native `write`/`edit` without
the W1/W2 rejects in [Native file tools](native-files.md#workspace-entry), or
write-capable operator or Workspace MCP tools — is equivalent to
`execute_code` and Machine-secret exfiltration. Workspace MCP calls still require
their normal eligibility and `tools.permissions` authorization. A Workspace-declared
server's tools are offered only when `tools.permissions` names an exact id or its
`mcp__<server>__*` namespace, because the server name is unknown at startup.
A configured `mcpServers` entry of the same name does not offer them.
A call rejected by a permission rule fails before execution, so it never
reaches the server.

### Lifetime and isolation

Workspace clients are separate from the process-wide operator MCP runtime.
Each client set is owned by one Chat and keyed by
`(chatId, canonicalRoot, workspaceGeneration)`. A successful entry starts the
matching clients and awaits initial connect/discovery within the existing MCP
startup/discovery bounds. Each server process runs on the Workspace's Machine,
the host Machine included. A bound Chat whose clients are not running starts
them at attempt start and awaits initial connect/discovery before tool
composition.
`workspaceGeneration` increments when entry establishes a binding, a switch
replaces it, an exit clears it, or preparation detaches it. Same-root re-entry
and exit on an unbound Chat leave the generation unchanged.
Each new client start rereads both Workspace MCP files and reapplies
interpolation.

At every attempt start, stale client keys for that Chat are stopped and
discarded before the current key is started. Exit, switch, detach, and process
shutdown stop the current clients; another process discards stale keys at its
next attempt. Idle clients are stopped after 30 minutes without a Run, and a
later Run starts a fresh generation-matching set. Same-root re-entry is a
no-op: it keeps the clients and does not reread configuration. The
Workspace resolver for the current key is layered over the operator resolver,
so declarations, executors, call state, and results never cross Chats or
owners, even when server names match.

### Shadowing and Run availability

Workspace and operator servers shadow only when their server ids are byte-equal.
If a Workspace server starts after the operator server's tools are already
declared in the active Run, it contributes no tools in that Run and the entry
result says `shadows from the next Run`; operator executors remain in place for
the rest of that Run. From the next Run, the successfully started Workspace
server supplies the same namespaced tool ids under the same exact-id
permission groups. A server that fails or is unavailable does not shadow.

A Workspace server whose id differs from an operator id only by ASCII case is
unavailable with reason `case-only collision with an operator server`, adds no
tools, and leaves the operator server unchanged. A successfully admitted
non-shadowing Workspace tool can be added to the entering Run and called on
the next model step. A later Run composes currently admitted Workspace tools
from its start, so the normal tool-availability announcement reports them.

### Machine Workspaces

A Workspace's root names a Machine, so its MCP servers resolve and run on that
Machine, the host Machine included. The hub sends only a server's name: the
Machine reads `<root>/.mcp.json` and `<root>/.stead/mcp.json`, reapplying the
same overlay and entry rules above, interpolates against its own environment
and filesystem, and starts stdio servers or opens HTTP servers with the hub's
own HTTP safeguards. A `localhost` URL therefore means the Machine, not the
hub, and a variable only the hub's worker defines leaves that server
unavailable with the unset-variable diagnostic, so its value never travels to
the Machine.

Declarations, admission, shadowing, permissions, redaction, lifetime, and
isolation are unchanged. Starting a server returns the protected values of the
definition the Machine actually started, and the hub treats them as secrets
from arrival, including values the Machine learns later such as an HTTP
session id. The Machine's stderr arrives as bounded, redacted diagnostics. A
client set is keyed by the Machine its root locator names, so one Chat never
shares declarations or call state across Machines. Stopping a
client cancels its channel, which terminates the server on the Machine. A lost
channel is a crashed server: calls in that Run fail, and the server returns on
a later start once the Machine is reachable again.

## Protocol and IDs

Supported session protocols: `2025-03-26`, `2025-06-18`, `2025-11-25` on both
transports. Sessionless `2026-07-28`, deprecated HTTP+SSE, and transport
fallbacks are unsupported.

Tools use `mcp__<server>__<tool>`:

1. Server key is case-sensitive ASCII `[A-Za-z0-9_-]+`, excludes `__`, and is
   at most 56 characters.
2. NFKC-normalize the remote name; collapse each run outside
   `[A-Za-z0-9_-]` to `_`; trim edge underscores; preserve ASCII case.
3. Prefix with `mcp__<server>__`; final ID is at most 64 characters.

IDs are never truncated or suffixed. Empty/long/non-executable names are
refused. ASCII-case-folded collisions across native and MCP catalogs refuse
every colliding member.

Stead offers the operator-configured tools of `mcp__<server>__*` for every
`mcpServers` entry (never a Workspace server's tools), and every exact id or `mcp__<server>__*` key in
`tools.permissions`. A `tools.permissions` key that starts with `mcp__` must be
an exact canonical ID or exactly `mcp__<server>__*`; any other `mcp__` key fails
boot without connecting. A grammar-valid key may name a server that is not
configured yet. Set a tool's value to `false` to hide it, including one tool
under an offered namespace. Fresh offline processes invent no unavailable IDs. After
successful discovery, each process retains only its last fully admitted exact
IDs for outage disclosure.

## Authorization and recovery

An offered MCP identity is safely admitted for a Run; offering it does not attest to an operation's effects. Every MCP
call also requires an applicable `tools.permissions` group. Remote annotations
grant no authority, and a missing or rejecting permission group refuses the
call. Write, send, delete, execute, financial, and administrative operations
are allowed only when the tool is offered and the call passes its
permission group. A tool that is not offered is uncallable in every permission
mode, including `bypass`.

Offering a namespace exposes every tool of the server, but a call needs a group
that allows it. Prefer exact-ID groups, and set `false` on tools that must never
run.

The worker records each MCP dispatch before invoking it. On queue redelivery,
any Run with a recorded native attempt or MCP dispatch fails as
`outcome_unknown` without re-running its model loop; open calls settle from
durable results where present, and no recorded operation is invoked again. A
Run with no native or MCP attempt may restart its tool loop from the first
step. MCP calls have no automatic retry.

## OAuth servers

An operator entry turns OAuth on with `oauth`: `true`, or an object with an
optional `scope` (space-delimited tokens, RFC 6749 section 3.3) and an optional
`authorizationServer` issuer URL for a server that publishes no protected
resource metadata (RFC 9728). A stdio entry cannot set it, and an entry with
`oauth` cannot carry a header named `Authorization`.

```jsonc
{
  "mcpServers": {
    "docs": { "type": "http", "url": "https://mcp.example/mcp", "oauth": true },
  },
}
```

Discovery fails closed. Stead reads the protected resource metadata, requires
its `resource` to cover the server URL, and uses its first authorization
server. It never falls back to the server origin. The authorization server
metadata must name the issuer that fetched it, as an exact string, list `S256`
in `code_challenge_methods_supported`, and use `https` for every endpoint.
Each request goes through address admission, and OAuth response bodies are
limited to 256 KiB.

A server with `oauth` on discovers its authorization server on each connect
and then connects with the installation grant of that resource and issuer. With
no usable grant it reports `auth` ("login required"), offers no tool, and runs
no reconnect timer. The log names it once with the command
`mcp:login <server>`. Every owner shares the one installation grant.

Stead reads the grant on each request, so a new login applies to the next
request. At the start of each Run attempt, a server in `auth` whose grants
changed since it failed reconnects before the tool catalog is built, and the
attempt waits for it for at most 30 seconds. After that the server stays
unavailable for the attempt and the reconnect goes on. No restart is needed.

Stead refreshes an access token that expires within 5 minutes. Two processes
that need a refresh together send one request: one takes a lease, and a refresh
token is never sent again after a request that may have reached the token
endpoint. A refresh with no answer, a refresh that fails, or a client secret
that Stead no longer holds gives the grant the state `needs_login`, and the
server reports `auth` until the next `mcp:login`. A refresh always uses the
token endpoint, the client id, and the authentication method that the grant
recorded. A rejected request that is not a tool call gets one recovery (a newer
stored token, else one refresh). A second rejection, or a rejected tool call,
is never sent again: the first marks the grant `needs_login`, and a rejected
tool call fails that call and reconnects the server, which recovers on its
`initialize` request. A `403` with `insufficient_scope` starts no refresh: Stead
records the scope of the challenge, keeps the grant, and reports `auth`. The
next `mcp:login` asks for that scope in addition to `oauth.scope`.

The token goes only to the origin of the grant's resource. A redirect from the
server is returned as it is and never followed, and a server that echoes the
token in a result shows the redaction marker.

### Log in, check, and disconnect

Run the commands on a host of the installation, from `apps/api`. They start no
HTTP server and claim no queue job.

```bash
pnpm mcp:login docs        # prints the URL, waits for the completion value
pnpm mcp:status            # one line per OAuth entry
pnpm mcp:status docs
pnpm mcp:disconnect docs
```

`mcp:login <server>` shows the server name, the origin that receives the token
(the resource origin), the issuer host, and the scope it requests beside the
authorization URL. The scope line names apart the tokens that only the server's
last `insufficient_scope` challenge added to `oauth.scope`, so you see what the
server asked for before you approve it. It flags the URL when the two hosts differ and neither is a subdomain of the
other. Open the URL, approve the login, and the browser lands on
`<first WEB_ORIGIN entry>/oauth/mcp/callback`. That page needs no sign-in. It
shows a completion value and sends nothing to the API. Paste the value into
the waiting command. The command checks the `state`, the issuer, the expiry
(10 minutes), and the server definition, which it reads again from the
configuration, then exchanges the code and stores the installation grant. It
accepts one value and ends. A leaked authorization URL stores nothing, because
only the waiting command holds the PKCE verifier.

A new login for a stored grant keeps the old grant until the new one is
saved. A login stores its grant only if the grant it found at its start is
still there: when `mcp:disconnect` or another login changed it in between, the
login fails with `store_conflict`, stores nothing, and you run it again.
`mcp:login` needs a configured Credential key to store the grant.

`mcp:status` discovers each entry and prints its state: `active`,
`needs login`, `not stored`, or `key missing` (the key that encrypted the
grant is no longer configured). It prints the issuer and the expiry time and
never a token. Without a server name it also prints, for each client listed in
`mcpOAuth.clients`, the redirect URI to register for it. `mcp:status` and
`mcp:disconnect` start without the key.

`mcp:disconnect <server>` deletes the grant and then asks the authorization
server to revoke the refresh token, when its metadata lists a revocation
endpoint. A failed revocation does not restore the grant and exits with 1.
For a grant whose key is gone, it deletes the row and says that revocation was
not attempted. Discovery has to succeed to find the grant of a server.

### Owner grants

An owner grant is the OAuth grant of one owner for one MCP server resource and
issuer. Owners hold their own grants and start them with Connect, below. A Workspace
entry with OAuth uses the grant of the Chat's owner once a grant binding of
that owner applies to it. The store keeps
each owner grant under that owner's row-level security, so only a request with
that owner's session reads it. `mcp:status`, `credential:status`, and every
other operator command and endpoint show no owner grant. Only
`credential:rotate-keys` and its purge reach owner rows, and they report them
only as counts.

Settings, MCP servers shows an owner their grants, their grant bindings, and
their declared servers; see [Your MCP servers](../reference/mcp-servers.md). An
owner lists their grants with `GET /api/v1/me/mcp/grants`, each with its
resource, issuer, expiry, and state: `active`, `needs login`, or `key missing`.
`DELETE /api/v1/me/mcp/grants/<id>` deletes, in one transaction, the pending
logins of that resource and issuer, every grant binding of them, and then the
grant. It then asks the authorization server to revoke the refresh token,
through the same address admission as an OAuth request. Every Workspace entry
of that key needs a new confirmation afterwards. That revocation and the code
exchange of a login completion are the two requests with owner Credential
material outside a Run: the token that a disconnect revokes, and the verifier
and client of a login. The revocation sends the token only to the revocation
endpoint that the issuer's metadata names, never to the MCP server. The grant
of another owner answers as an unknown id.

An owner grant refreshes under the same lease, exchange marker, and
conditional write as an installation grant. Each of those steps runs under the
owner's row-level security, so a process acting for another owner can neither
take its lease nor write it, and the installation's system lane reaches none
of them.

### Workspace entries with OAuth

A remote Workspace entry can turn OAuth on with `"oauth": true`, or with an
object that sets `scope`:

```jsonc
{
  "mcpServers": {
    "docs": {
      "type": "http",
      "url": "https://docs.example.com/mcp",
      "oauth": { "scope": "read" },
    },
  },
}
```

- The URL must use `https` and holds no interpolation token, a `:-default`
  fallback included, so no secret is expanded into it. Stead shows and stores
  the URL, and the Machine reports it, so never write a secret into it
  literally, such as a `?token=` query: Stead cannot detect one.
- The entry carries no `headers` and no `authorizationServer`. Each of these
  makes the server unavailable with a diagnostic that names the field.
- The Machine reports the URL and the scope of such an entry and never opens
  it. The hub opens it through address admission and sends no `mcp.open` for
  it, so no token, client secret, or authorization URL reaches a Machine. A
  server that only the Machine's network reaches is unavailable: there is no
  fallback to the Machine relay.
- The hub uses the grant of the Chat's owner, never the installation grant and
  never another owner's, and only while a grant binding of that owner, root,
  and entry digest applies. Without a usable grant or a binding the server is
  unavailable as `auth`, and no request carries a token.
- An entry whose name equals an operator server name in any ASCII case never
  shadows it: it is unavailable as `name_collision`, and the operator server
  keeps its tools. The check runs again on each request, so an operator server
  added after a confirmation still wins.
- The binding is read again for each request. A disconnected binding stops the
  next request, and the server needs a new confirmation.
- The connection runs only inside a Run attempt of an `owner` or `agent`
  origin. Outside an attempt its fetch refuses every request but the close of
  the transport, and that close carries no token. The client set runs no
  reconnect timer and no periodic discovery. At each attempt start, an
  unavailable server gets one reconnect. The attempt waits for it for at most
  5 seconds when the server dropped after it was ready, once for each drop, and
  otherwise does not wait. A server in `auth` reconnects only when its grant or binding changed, and the
  attempt waits for it for at most 30 seconds. A reconnect stops when the
  attempt ends, and a changed grant stays pending for the next attempt start.
- When the owner enters the Workspace, the entry result reports a server that
  needs a login as `auth`, and the owner sees a login card beside it: the
  server name, the origin that receives the token, the login host, and the
  registrable-domain warning when it applies. The card offers Connect when no
  usable grant exists, and Confirm when the owner's grant of that server only
  lacks a binding for this root. The card is a display-only part of the reply:
  no model request, compaction, search, recall, public share, or shared fork
  carries it. A Chat whose root came from Chat creation, a Project, or a fork
  shows no card until the owner enters the Workspace; the server stays `auth`.
- Connect from a card opens the login at once when the fresh answer names the
  origin, the login host, and the warning that the card showed. When the entry
  or its metadata changed since, the card shows the fresh answer first and
  opens the login only when the owner continues.

### Owner logins and Connect

An owner starts a login for a Workspace entry of a Chat with
`POST /api/v1/me/mcp/connect`, which names the Chat and the server. Stead takes
the owner from the session and the Machine and the root from the Chat, never
from the request, which refuses any other field. `POST
/api/v1/me/mcp/bindings/<id>/connect` starts a login for the entry of a grant
binding, from the Machine and root of that binding. `POST
/api/v1/me/mcp/servers/<id>/connect` starts one for an `oauth` declaration. That
login has no Machine or root and writes no binding: it records its resource and
issuer on every `oauth` declaration of the owner with the same URL. It fails as
`server_changed` or `store_conflict` when the declaration changed meanwhile.

- Stead reads the entry again from the Machine, discovers the server, and
  registers a client when one is needed, outside any Run. The discovery
  changes no client set.
- It stores the login as a row of `mcp_oauth_logins` before it answers: a
  SHA-256 of the `state`, the PKCE verifier sealed with the Credential keys,
  the endpoints that discovery found, the client, the definition digest with
  the id of its key, the grant of the key, and the Machine and the root. The
  login expires after 10 minutes, and each new login deletes the expired rows
  of its owner.
- The answer holds the authorization URL, the server name, the origin that
  receives the token, the issuer host, and the requested scope with the tokens
  that only the last `insufficient_scope` challenge added. Its `state` starts
  with `o.`. The answer is `no-store` and goes only to the owner who asked.
- When the issuer host has another registrable domain than the resource host,
  by the Public Suffix List with its private section, the answer starts with
  the warning `Login is handled by <issuer host>, not <resource host>`. An IP
  literal, or a host with no registrable domain, is its own domain. The
  operator command `mcp:login` keeps its subdomain rule.
- The callback page sends an `o.` callback to `POST /api/v1/mcp/oauth/complete`
  under the session of the browser. The API claims the login of that owner and
  `state` once, compares the definition digest with the entry that the Machine
  reports now, checks `iss` and the callback path, exchanges the code with the
  endpoints recorded at the start, and writes the grant and the grant binding
  in one transaction that also deletes the login row. A changed entry fails as
  `server_changed`. The page shows the result and a link back to the Chat, or to
  Settings for a login that names no Chat.
- A login of another owner, a forged `state`, or a callback with no session
  finds no login. The page then tells the owner to sign in and select Connect
  again, and it shows no completion value and never the `code`. The API log
  names the reason of each failed login, such as `invalid_response`.

### Grant bindings

A grant binding is the approval of an owner for one Workspace entry with OAuth
at one Workspace root. A login from a Workspace entry writes its binding with
the grant. When the owner already holds a grant of that resource and issuer,
`POST /api/v1/me/mcp/bindings` confirms its use for the entry of a Chat
without a new login: the request names the Chat, the Workspace root the card
was shown for, the server, the resource and issuer of the grant, and the digest
and key id that the entry card showed. A card of another root than the one the
Chat is bound to now answers `409` with `server_changed`.

- Stead takes the Machine and the root from the Chat and reads the entry again
  from the Machine. The digest must name that entry under the key id the card
  showed, and the resource must have the origin of the entry URL. A changed
  entry answers `409` with `server_changed`.
- An entry whose name equals an operator server name in any ASCII case is never
  bound and answers `409` with `name_collision`. Without a grant of that key,
  the request answers `409` with `no_grant`.
- The new binding takes its digest under the first Credential key, and it
  replaces the earlier bindings of the same entry under another key, or under
  a key the operator removed. A login of the entry applies the same rule.
- `GET /api/v1/me/mcp/bindings` lists the bindings of the owner with the state
  of their grants. It returns no digest.
- `DELETE /api/v1/me/mcp/bindings/<id>` deletes, in one transaction, the
  pending logins of that root, resource, and issuer, whatever their digest,
  and then the binding. A completion that raced it writes nothing.

The definition digest is an HMAC under a key derived from the first Credential
key, stored with the id of that key. A rotation that keeps the old key keeps
every binding; removing that key voids the bindings under it, and the owner
confirms again.

## Owner-declared servers

An owner declares remote MCP servers of their own with
`/api/v1/me/mcp/servers`: `GET` lists them, `POST` adds one, `PUT /<id>`
replaces one, and `DELETE /<id>` deletes one. A declaration has a name, an
`https` URL, and one mode: `oauth` for an owner grant, `none` for no
Credential, or `header` for one header value of the owner.

- A name follows the server id rule and may not equal an operator server name
  or another declaration of the owner in any ASCII case. Such a name answers
  `422` with `name_collision` or `name_taken`.
- A body with `command`, `args`, `env`, `authorizationServer`, or any other
  field outside the declaration answers `400` and stores nothing. A URL that is
  not `https`, or that holds a user name or a password, answers `422` with
  `invalid_url`, also for a host in `mcpOAuth.privateHosts`.
- The header name is `Authorization` or an `X-` name, in any ASCII case.
  Hop-by-hop names, `X-Forwarded-*`, `X-Real-IP`, `X-HTTP-Method-Override`, and
  `X-Method-Override` answer `422` with `invalid_header_name`. The value is at
  most 8 KiB of visible Latin-1 characters with no control character;
  anything else answers `invalid_header_value`. An installation with no
  `credentialStore.keys` cannot store a value and answers `key_missing`.
- The header value is write-only. It is an owner Credential row of the kind
  `header`, sealed with the origin of the URL, and joins the protected values
  when it is saved. A read returns the header name and `valueSet`, never the
  value.
- An update that changes the origin or the header name needs a new value, and
  answers `422` with `header_value_required` without one. An update that keeps
  both can omit the value. Deleting a declaration deletes its header value; an
  owner grant stays, because another declaration can use it.
- `credential:rotate-keys` re-encrypts header values, and its purge counts them
  under the kind `header`. A purged value leaves the declaration with
  `valueSet` false; the owner enters a new value with an update.
- A read returns the state of each `oauth` declaration: `active`, `needs login`,
  or `not stored`. It is the state of the grant that the last login recorded, so
  a read sends no request to the server. A grant whose key is gone reads as
  `needs login`.
- Another owner's declaration answers as an unknown id.

### Declared servers in Runs

- Each Run attempt whose origin is `owner` or `agent` and whose mode is not
  `read-only` starts the declared servers of the Chat's owner, with or without
  a Workspace. The Runs of another owner never get them. A `read-only`
  attempt starts none, reconnects none, and offers none of their tools.
- The servers of a Chat form one set, keyed by the declarations of the owner.
  An edit applies at the next attempt start; a set that no attempt used for 30
  minutes stops.
- Every declared server runs on the hub, never on a Machine, and sends
  requests only inside an attempt. A server that drops stays down until the
  next attempt start reconnects it. No reconnect timer and no periodic
  discovery run.
- Every request to a declared URL passes address admission with no
  `mcpOAuth.privateHosts` exemption, in every mode, and follows no redirect.
  A declared server that names or resolves to a refused address is
  unavailable, and nothing is sent to it.
- The header value goes only to the origin of the declared URL. A tool result
  that echoes it shows the redaction marker. A `401` makes the server
  unavailable as disconnected, not `auth`, and the owner replaces the value
  in Settings. A purged value makes it unavailable with `header_missing`.
- An `oauth` declaration uses the owner grant of its resource and issuer, with
  no binding, and declarations of the same resource and issuer share it.
  Without a usable grant the server is `auth`.
- Each attempt start reads the grant of a connected `oauth` server again, and
  the binding of a Workspace entry. After a disconnect the next Run offers none
  of its tools and shows a login notice.
- A declaration named like an operator server you added later, in any ASCII
  case, is unavailable with `name_collision`; the operator server keeps its
  tools and permission groups. A Workspace server named like a declaration of
  the Chat's owner is unavailable with `name_collision` too.
- A declared tool is offered without a `tools.permissions` key, and each call
  needs an accepting group unless `mcpOwnerServers.allowCalls` is on. See
  [tool-call permissions](tool-call-permissions.md#owner-declared-servers).

### Login notices

A Run that starts while an MCP server of its owner needs a login adds a login
card to the reply, before the first model request. It covers a Workspace entry
with `oauth` and a declared server in `auth`.

- The card of a Workspace entry offers Connect or Confirm, as the card of an
  entry result does. The card of a declared server holds its name and a link to
  Settings, MCP servers, where the owner selects Connect.
- A server gets no second card for the same action. A new card follows a new
  action, a changed definition digest, or a login that was lost again. A retry,
  a Continue, and a Regenerate keep the card in the reply they write.
- A `read-only` Run starts no declared server and shows no notice for one.
- The model never receives a card. The tool availability reminder names a
  server in `auth` that has no known tool yet, with the reason only. A public
  share and a shared fork hold no card.

## OAuth address admission

`mcpOAuth.privateHosts` lists the hosts that MCP OAuth may reach on a private
address. It takes effect with OAuth servers; nothing reads it before that.

```jsonc
{ "mcpOAuth": { "privateHosts": ["10.0.0.5", "mcp.lan:8443"] } }
```

- Each entry is one exact host name or IP literal with an optional port. An
  entry without a port matches every port. A range such as `10.0.0.0/8` fails
  startup.
- Only this file can add to the list. A Workspace file, an owner declaration,
  and server metadata cannot.
- A listed host skips the refusal of private and reserved addresses. Cloud
  metadata addresses (`169.254.169.254` and the equivalents of other clouds),
  the unspecified addresses, and the host name `metadata.google.internal` stay
  refused, and every OAuth URL must still use `https`.
- A name is resolved once per request and the connection is pinned to the
  addresses admission accepted. An unlisted name that resolves to a listed
  address stays refused.
- For a Workspace entry and an owner declaration, a listed host is exempt only
  for the requests to their authorization server: discovery of its metadata,
  registration, token, and revocation. A request to the MCP server URL gets no
  exemption.

## OAuth clients

An OAuth server must know Stead before it issues a token. Stead presents one
client for each installation and authorization server, chosen in this order:

1. A client you listed in `mcpOAuth.clients`.
2. The installation's client metadata document, when `mcpOAuth.clientMetadataDocument`
   is on (the default), the first `WEB_ORIGIN` entry is public `https`, and the
   authorization server advertises both `client_id_metadata_document_supported`
   and `authorization_response_iss_parameter_supported`. Stead stores nothing
   for it.
3. A client that Stead registers once by dynamic client registration and stores
   encrypted. Two owners who start at a new server share that one registration.
   Stead uses a registered client only when the server's
   `authorization_endpoint` and `token_endpoint` have the same origin, or the
   server advertises `authorization_response_iss_parameter_supported`.
   Otherwise the login fails with `issuer_unverifiable` before Stead registers,
   and you list a client for that issuer.

If none is possible, the login fails and says to list a client for that server.
These settings take effect with OAuth servers; nothing reads them before that.

```jsonc
{
  "mcpOAuth": {
    "clientMetadataDocument": true,
    "clients": [
      {
        "issuer": "https://auth.example",
        "clientId": "stead",
        "clientSecret": "{env:MCP_AUTH_CLIENT_SECRET}",
        "redirectUri": "https://stead.example/oauth/mcp/callback/ZE2J8ayaFIfCkeB3Lk-qemb1r9-rp1zMy8gyNIm2Xq0",
      },
    ],
  },
}
```

- `issuer` is the `issuer` of the server's metadata, an `https` URL, compared
  as an exact string: `https://auth.example/tenant` and
  `https://auth.example/tenant/` are two issuers.
- `clientSecret` is a whole `{env:}` or `{path:}` token, protected like other
  configuration secrets. Without it the client is public (`none`); with it the
  method defaults to `client_secret_basic`, and `tokenEndpointAuthMethod` can
  say `client_secret_post`.
- `redirectUri` is the redirect URI you registered. It must be the redirect
  URI of the client's issuer (below). Stead cannot change your registration,
  so while it differs a login fails and shows the URI to register. Leave it
  out to skip the check.
- A listed client is never stored. Adding one changes new logins only: an
  existing grant keeps the client that issued it.

### Redirect URI and the web origin

A listed or registered client uses a redirect URI for its issuer:
`<first WEB_ORIGIN entry>/oauth/mcp/callback/<segment>`, where the segment is
the unpadded base64url SHA-256 of the exact issuer string. Register that URI
for a client you list; `mcp:status` prints it. Only the client metadata
document uses `/oauth/mcp/callback` with no segment. A separate URI for each
issuer lets an authorization server refuse a login that another issuer's
metadata steered to it, and a login refuses a callback that arrives on a path
other than its own redirect URI. The redirect URI must use
`https`; a loopback origin such as `http://localhost:3000` may use `http`. With
any other `http` origin a login fails and says to use `https`. When you change
the first `WEB_ORIGIN` entry, Stead registers a new client for new logins and
leaves existing grants on the client that issued them. A client you listed
must already have the new redirect URI.

### The client metadata document

The web origin serves one static document at `/oauth/mcp/client.json`. Its
`client_id` is its own URL, its `redirect_uris` holds only the callback URI with no segment, and
its `token_endpoint_auth_method` is `none`. It holds no secret and no owner
data, and it follows the first `WEB_ORIGIN` entry, never the request's `Host`.
An origin counts as public only when every address its host name resolves to
passes the fixed refusal set of address admission; `mcpOAuth.privateHosts` never
makes an origin public. If an authorization server cannot fetch your web origin
(an access proxy, an IP allowlist), set `mcpOAuth.clientMetadataDocument` to
`false`: the document answers `404` and Stead registers by dynamic client
registration.

`credential:status` lists no client registration, and `credential:rotate-keys`
re-encrypts it with the other rows.

## Workspace entry migration

**Breaking:** offering an MCP tool no longer attests that it is read-only. What
offering selects, and the permission group every call needs, are described in
[MCP tools](../reference/tools/mcp-tools.md); the Workspace entry policy and
its W1/W2 rejects are in [Native file tools](native-files.md#workspace-entry).

Tool arguments leave Stead. Trust the server for any conversation data the
model may send. Redirects are disabled. Private/loopback endpoints are allowed;
MCP is not a network sandbox.

## Runtime

- Each process eagerly creates one client/session per server. One failure does
  not block startup, native tools, or other servers.
- Complete discovery refreshes every jittered 48-72 minutes. Turns use the last
  atomically published catalog and never wait for network I/O.
- Disconnect withdraws executors immediately while retaining admitted IDs for
  unavailable disclosure. Remote reconnect uses full jitter capped at five
  minutes. Stdio retries in a bounded burst, then only on periodic refresh.
- Complete discovery replaces remembered IDs; no stale declaration/executor is
  retained.
- API and worker state may differ. Workers execute only an exact ID plus
  canonical-hash match against the attempt's admitted declaration; mismatch
  settles unavailable.
- Provider input, manifests, and rebinding
  contain exact admitted IDs/declarations, never wildcard config.
- Availability reminders appear on a fresh conversation or after a compaction
  checkpoint, and later only for changes.

## Deployment

Pre-alpha deployments run one code revision. Restart every API and worker with
matching server config, secrets, and reachability. Enable one
exact MCP tool first and verify execution, permission denial, outage recovery,
unknown-outcome recovery, and secret absence before adding more.

Before an availability-writer migration, stop API writers and drain accepted
Runs on compatible workers. Apply the migration, then restart every process on
the matching revision. Rollback stops new authoring, drains accepted Runs on
compatible workers, then reverses the schema and binary order.

## Troubleshooting

| Symptom                            | Check                                                                                              |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- |
| Config rejected                    | exact entry fields/type; URL/userinfo; server-ID grammar; header collisions/ownership              |
| Server offline                     | reachability, TLS, auth, and secret availability from that process                                 |
| Protocol unsupported               | server negotiates one of the three supported revisions                                             |
| Tool missing                       | tool not set to `false`; canonical `mcp__` key; schema/name collisions; complete bounded discovery |
| API advertises, worker unavailable | matching restarted config/secrets, endpoint reachability, declaration hash                         |
| Stdio server fails                 | executable on inherited `PATH`, declared env, sub-30-second startup, captured stderr               |
| Valid path refused/redacted        | a low-entropy interpolated value became protected                                                  |
| Secret interpolation fails         | env/file exists in every process; never move it into URL/log output                                |
