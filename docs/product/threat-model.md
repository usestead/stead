---
summary: "Stead's installation-wide threat model: assets, actors, trust boundaries, invariants, and accepted risks"
read_when:
  - you are deciding whether to enable host tools, Machines, or Workspace MCP for several users
  - you are checking whether a security report is in scope
  - you are reviewing a change that adds a trust boundary, an actor, or an accepted risk
---

# Threat model

This page owns Stead's installation-wide threat model: the assets, the actors,
the trust boundaries, the invariant each boundary keeps, and the risks Stead
accepts. A per-feature page owns the detail of one boundary, and this page
links to it. When this page and an owning page or OpenSpec capability
disagree, the owning source wins and this page is stale.
[SECURITY.md](../../SECURITY.md) owns how to report a vulnerability and
which reports are in scope.

A change that adds a trust boundary or an actor, or that weakens an invariant
here, updates this page in the same PR. [REVIEW.md](../../REVIEW.md#security)
makes that a blocking check.

## Deployment assumptions

- One installation is one deployment of web, API, and worker processes over
  one PostgreSQL database.
- The installation serves several users who do not trust each other. Tenant
  isolation between them is a security boundary. This is the main difference
  from single-operator harnesses such as OpenClaw, which declare users on one
  gateway out of scope.
- The operator is trusted. The operator installs Stead, writes the
  configuration file, and owns the host and every configured Machine.
- `apps/api` owns authentication and all PostgreSQL access. `apps/web` is a
  thin client with no database.

## Assets

| Asset              | What it covers                                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| Owner data         | Chats, messages, Run events, Projects, Knowledge Spaces, media objects, personalization            |
| Credentials        | provider keys, stored logins, MCP and GitHub Credentials, Credential keys, resolved secret values  |
| Session tokens     | the opaque session secret in the cookie or bearer header                                           |
| Executor authority | the OS user of the host and of each Machine and SSH host: its files, environment, and network      |
| Operator policy    | the configuration file: tool allowlist, permission groups, permission modes, Machines, MCP servers |

## Actors

| Actor                     | Trust      | Can do                                                                                |
| ------------------------- | ---------- | ------------------------------------------------------------------------------------- |
| Operator                  | trusted    | everything the configuration and the host allow                                       |
| Owner                     | own data   | read and change their own items, and start Runs within operator policy                |
| Another user              | untrusted  | everything an owner can do, against their own items only                              |
| Unauthenticated visitor   | untrusted  | register, sign in, and read public shares                                             |
| The model                 | untrusted  | request any tool call in the tool catalog, with any arguments                         |
| Untrusted content         | untrusted  | web pages, files, Knowledge, recalled Chats, MCP results, repository text, job output |
| Repository in a Workspace | untrusted  | its `.mcp.json`, instruction files, and scripts run when an owner enters or uses it   |
| MCP server                | per server | its software is trusted as the operator installed it, and its output is not           |
| Model provider            | contracted | receives the full model input of each request it serves                               |
| Compromised Machine       | untrusted  | acts as its own OS user, and a remote Machine holds no hub Credentials                |

The model is not a trusted principal. Any content the model reads can steer
it. Stead therefore enforces every boundary below outside the model, and no
security claim rests on the model obeying an instruction.

## Trust boundaries

### Client to API

Identity comes only from the server-validated opaque session. Client input
and model arguments never select the acting user or tenant scope.

- The token is 32 random bytes. Stead stores only its SHA-256 hash.
- The cookie is `HttpOnly` and `SameSite=Lax`. CORS admits only the exact
  configured web origins, with credentials.
- Stead issues no CSRF token. It relies on `SameSite=Lax` and exact-origin
  CORS. A new state-changing `GET` route breaks that assumption.
- Proxy headers are ignored unless the operator sets `http.trustProxy`.
- The API checks Administration access against the authenticated user ID on
  each protected request. A browser flag or an organization role cannot grant
  this access. Listed users have only their existing organization roles and
  row visibility, with one exception: they read the
  [reports](reference/tools/report.md) of every owner.
- Stale API replicas can admit a removed user until they leave service. Browser
  history can show content delivered before revocation. Neither a restored view
  nor a stale sidebar grants new API access after the cutover. See
  [Administration access](operator/administration.md) for deployment order.
- Stead keeps unsent prompt text in browser storage under the authenticated
  owner's ID. Signing out hides those drafts in the app but does not erase
  them. Anyone who can inspect that browser profile or run scripts on the
  Stead origin can read them. Clear site data to erase drafts on a shared device.
  New Chat submissions name the owner ID that the composer used to load the
  draft. The API rejects the submission if its authenticated owner differs.
- Session lists expose creation and activity metadata only to the authenticated
  owner. IP addresses and User-Agent values are evidence for the owner.
- Password changes require the authenticated cookie and current local password.
  The API limits verification attempts and sends the replacement token only in
  the session cookie.
- Registration and password change reject passwords that are short, over 72
  bytes, in a bundled breached-password list, or built from the account's
  own words. The list ships with the API, loads at startup with a pinned
  digest, and sends nothing outside the installation. A list that is missing
  or altered stops the process. A sign-in with a password that fails the rules
  succeeds, and the session carries the failed rule so the owner can change it.
  The list can reject a password that is not breached, and it cannot reject
  every breached password. See [account passwords](operator/passwords.md).
- Session lists include a device summary that Stead parses from the stored
  User-Agent values. The values come from the client, so the summary is
  evidence for the owner and no authentication signal.
- Revoked credentials fail new authentication. An open live WebSocket closes
  at its next successful session recheck.
- The quiet-hours window is owner-keyed account data. It sits behind forced
  row-level security with no public-read policy, and the owner always comes
  from the session. It never reaches model context. The notice is client-side
  friction, not a control: another client or a direct API call ignores it, and
  it stops no Run and disables no tool. A wrong device clock moves the window
  on that device.
- Registration, sign-in, a status route, and public shares are the
  unauthenticated API routes. A public share shows text only and omits the
  owner's private parts.
- The web origin also exposes the password-manager discovery redirect and
  status-code probe. The password page checks the session before showing the
  form. Password changes need Web Locks in a secure browser context, such as
  HTTPS or localhost. Tabs use the lock to wait for the replacement cookie.
  When a request or live connection signals session loss, the browser checks
  its current cookie before sending the owner to sign in.

Owned by [SPEC.md §6](../../SPEC.md#6-identity-and-ownership) and
[SPEC.md §22.0](../../SPEC.md#220-web-and-api-boundary).

### API to PostgreSQL

Tenant isolation is enforced in the datastore, and it fails closed.

- Every tenant table has row-level security with `ENABLE` and `FORCE`.
- Queries run with a transaction-local trusted user id. A query with no
  identity sees no tenant rows, with two exceptions. Administration reads
  `reports` of every owner under a transaction-local marker,
  `app.reports_administration`, through a policy for `SELECT` only. The
  Telegram channel resolves a sender the same way
  ([below](#telegram-to-api)).
- The public-share read runs with an empty identity, so only select-only
  public-read policies match.
- Cross-tenant discovery functions are `SECURITY DEFINER` and run as
  `app_rls`. The rule is that they return only identifiers, timestamps, or
  counts. The `app` role never gets membership in `app_rls`.
- Org unit membership grants no access to Chats, Projects, tools, or
  Knowledge.

Owned by [apps/api/src/db/AGENTS.md](../../apps/api/src/db/AGENTS.md) and
[SPEC.md §7](../../SPEC.md#7-authorization-and-roles).

### Run to tools

The model can request any call. The gates below decide, in order, and a call
runs only when each gate that applies admits it.

1. The tool allowlist decides whether the tool is offered at all.
2. The tool classification of every tool is fixed. It never grants execution
   by itself.
3. The owner's permission mode for the Run applies. `read-only` admits reads
   and plain Workspace transitions only. `bypass` skips gate 4 and nothing
   else.
4. A permission group for the exact tool id must allow the call. A missing
   group rejects, and a reject clause outranks every allow clause.
5. The Workspace pin, when set, checks native mutation targets and the `bash`
   working directory.
6. The native attempt record makes sure a file change, a shell change, or a
   write to a Chat never runs twice.

MCP tools are classified `unverified`. An MCP allowlist entry is eligibility,
not a statement about what the tool does.

Owned by [tool-call permissions](operator/tool-call-permissions.md),
[permission modes](reference/permission-modes.md), and the
[`workspace-pin`](../../openspec/specs/workspace-pin/spec.md) capability.

A `write` on a Chat locator sends a message to another Chat and can start a Run
there. These controls bound it:

- The owner comes from the Run, never from an argument. A Chat of another owner,
  a deleted Chat, and an absent Chat give one `not_found`. RLS applies in every
  permission mode.
- The started Run takes the lower of two modes: the mode of the Run that wrote,
  and the mode the owner last accepted in the recipient Chat. If the operator
  does not enable that mode, the Run takes the highest enabled mode below it. A
  Chat in which the owner accepted no mode takes no message. A live Run with a higher mode than the writer never
  takes the message.
- A message is a context item with a sender that Stead names. It is not text of
  the owner, and it grants no tool and no permission.
- `write` refuses `replace` and empty content for a Chat, so a message changes
  nothing that the Chat already holds. It does not start an owner message that
  waits in a paused queue.
- Each message, fallback relay, and failure notice adds one to the count of its
  write chain, in the transaction that stores it. At the limit Stead refuses the
  write.
- The context item never names the permission mode or a policy decision.

Owned by [messages between Chats](operator/chat-messaging.md).

### Hub to Machine

The hub keeps the Run loop, Credentials, and the native attempt record. Only
tool execution crosses to a Machine.

- Machines exist only when the operator configures them.
- Each Machine name binds to one Machine instance id. A mismatch stops the
  operation. The binding catches misconfiguration, not impersonation.
- Registered paths bound which paths the model can address. They do not
  confine what a process can reach.
- The host Machine daemon gets only a base environment, so a Workspace
  declaration cannot read a worker-only variable by name.

Owned by [Machines](operator/machines.md#threats) and the
[`remote-machines`](../../openspec/specs/remote-machines/spec.md) and
[`machine-daemon`](../../openspec/specs/machine-daemon/spec.md) capabilities.

A [Bash monitor](reference/tools/monitor.md) belongs to its Owner and Chat.
The worker reads only the pinned job. It checks standing permission on the job
and both streams before sampling and again before disclosing new output.
A Run's bypass never grants a monitor standing access. The Machine stores raw
capture. The worker reads raw bytes into memory, then redacts and bounds the
excerpts before storing model context.
Stead withholds excerpts when capture gaps prevent safe redaction. Source
revocation suppresses undelivered progress but does not erase authored history.

### Telegram to API

A Telegram bot is an ingress without a session, so the Telegram account stands
for the owner.

- The owner starts the link in a signed-in client. The code has 128 random
  bits, is stored as a hash, works one time, and expires after 10 minutes.
- An account without a link starts nothing and stores nothing. Only private
  chats count.
- A message from Telegram acts with the mode `default`. Behind a live `bypass`
  Run it waits, and only the signed-in owner can steer that Run with it.
- The lookup of the owner runs under the transaction-local marker
  `app.channel_ingress`. Its policies admit a read of Telegram identities, of
  link codes, and of the bot row. The effect of a message then runs under the
  identity of that owner, and the marker is set again only to move past the
  update.
- The bot names the Stead account when it confirms a link and offers
  `/unlink`, so a person who opened the link of someone else can tell.
- The bot token is part of each request URL. The client reports only the kind
  of a failure, and Sentry records no such request.

Owned by the
[`telegram-channel`](../../openspec/changes/telegram-channel/specs/telegram-channel/spec.md)
capability.

### Hub to SSH host

Stead's own SSH options win over the included configuration: a pinned host
key, strict checking, batch mode, and no agent unless the operator selects
one. Model-authored text never reaches an SSH option or the remote argument
list. It travels on standard input.

Owned by [SSH](operator/ssh.md#threats) and the
[`ssh-locator`](../../openspec/specs/ssh-locator/spec.md) capability.

### Hub to MCP server

An operator-configured MCP server is an operator-approved outbound data
boundary. A stdio server gets only its declared environment, and it runs as
the Stead OS user without a Sandbox. Redirects are refused. Private network
endpoints are allowed, so MCP is not a network control.

Entering a Workspace is the trust decision for its `.mcp.json`. Stead runs no
separate check per server.

OAuth requests, and connections to an OAuth server, get a stricter egress rule
because a repository or a server's own metadata, not the operator, can pick
the URL. The hub resolves each host once per request, judges every address,
and pins the socket to the admitted ones. It refuses private, reserved, and
cloud metadata addresses, including the IPv4 address that a mapped, NAT64, or
6to4 address embeds, and it follows no redirect without judging the hop.
Metadata and unspecified addresses are refused for every source and every
listed host. Only the operator's `mcpOAuth.privateHosts` exempts a host, and an
exemption never lifts the `https` rule. An operator-configured server also
exempts its own host and port, and the host and port of its configured
`authorizationServer`, in the same way. That exemption covers only the
requests made for that entry, including the refreshes and revocations of its
grant: another entry that shares the grant never uses it. The rule takes
effect with OAuth servers.

One client registration serves each installation and authorization server,
stored as an installation row that only the system context reads. A shared
registration means one owner's login can fail for all of them if the server
revokes it, so only a code exchange that returns `invalid_client` deletes it,
and only the registration that exchange used, so a newer one stays. A replaced
registration writes no grant, and no refresh touches it. A registered or
configured client uses a redirect URI for each issuer, so the authorization
server that holds a registration can refuse a request that names another
issuer's URI. Stead
sends no registration, token, or revocation request through a redirect, and
it maps their failures to closed reasons: no SDK message and no response body
reaches an error, a log, or owner output.

The redirect URI of each issuer does not stop a mix-up on its own. An attacker
can register a client at an honest server with Stead's redirect URI for a
hostile issuer. That issuer's metadata then points the authorization endpoint
at the honest server, keeps its own token endpoint, and returns the
attacker's client id from dynamic client registration. The honest server
accepts the redirect URI, so the code and the PKCE verifier would reach the
hostile token endpoint. Stead therefore uses a registered client only when
the authorization and token endpoints have the same origin, so the code can
reach only the token endpoint of the server that issued it, or when the server
advertises `iss` support, so a callback with another issuer's `iss` is refused
before the exchange. Otherwise the login fails before Stead registers or
builds an authorization URL. A configured client is exempt: the operator
chose that issuer's client.

Accepted risk: two mix-up cases remain for operator-configured servers. A
hostile issuer whose authorization and token endpoints share an origin can
relay the browser from its own authorization endpoint to the honest server,
and its metadata can name the honest server for both endpoints. The origin
rule refuses neither, and the code or the honest server's tokens can then
reach the hostile issuer. Both need the configured server, or the
authorization server the operator named, to be hostile, and the operator
chose that server; the consent page at the honest server also names the
attacker's client, not Stead. Stead accepts both cases for Workspace and owner
sources too, although a repository or an owner, not the operator, chose that
metadata. Connect shows the server name, the origin that receives the token,
and the issuer host beside the URL, warns before the URL when the issuer has
another registrable domain than the resource by the Public Suffix List, and
the consent page at the honest server names the attacker's client. The
warning does not show when the resource, the issuer, and the relay all sit on
the attacker's domain.

The installation also serves a public client metadata document at
`/oauth/mcp/client.json`. It is static, holds no secret and no owner data, and
the API builds it from the first `WEB_ORIGIN` entry, never from a request
header, so a forged `Host` cannot change the client id or the redirect URI.
It lists only the callback with no issuer segment, which no other client uses.
Anyone can read it, as an authorization server must. Stead uses it only with a
server that advertises `iss` support, because one document serves every
issuer and only the `iss` check then tells them apart. The operator can turn it
off.

An installation OAuth login lives only in the waiting `mcp:login` process: it
holds the `state`, the PKCE verifier, the definition digest, the row id and
version of a stored registration, and the expiry, and stores no row.

An owner login starts with Connect. The API takes the owner from the session,
and the Machine and the root from the Chat or the grant binding, never from
the request. It reads the Workspace entry from the Machine, which reports the
URL of an entry with OAuth only when that URL holds no interpolation token, so
no Machine secret reaches the card, the answer, or a stored column. The login
is a row of `mcp_oauth_logins` under enabled and forced row-level security
with an owner policy and no system policy: the SHA-256 of the `state`, the
PKCE verifier sealed with the Credential keys, the metadata that discovery
found, the definition digest with its key id, and the grant of the key. The
Connect answer is the one owner output that holds a `state`: it goes only to
the owner who asked, as `no-store`, and no log, Run event, or entry result
holds it. A request to the MCP server URL of a Workspace or owner source gets
no `privateHosts` exemption; only its authorization-server requests do.

The completion runs under the session of the browser. It claims the login of
that owner and `state` in one statement, so another owner's `state` finds
nothing, and a second completion sends no code. It compares the definition
digest with the entry that the Machine reports now, checks `iss` and the path,
exchanges the code with the endpoints recorded at the start, and writes the
grant and the grant binding in one transaction that deletes the login row and
fails when the row is gone. A grant disconnect deletes the login rows of its
key, every binding of that key, and then the grant, in one transaction, so a
completion that loses the race writes nothing and its tokens go to
revocation. A binding left without its grant would attach the next grant of
that key to a repository with no new approval. A binding disconnect deletes
the login rows of its root, resource, and issuer, whatever their digest,
before the binding. A confirmation takes the Machine and the root from the
Chat, reads the entry again, needs the digest that the card showed, and is
refused for an entry named like an operator server.

The hub opens a Workspace entry with OAuth itself. The Machine resolves the
entry and reports its URL, and the hub sends it no `mcp.open`, no token, no
client secret, and no authorization URL, because model-run `bash` shares the
daemon's OS user. The connection uses the grant of the Chat's owner and only
while a grant binding of that owner, Machine, root, and entry digest applies.
The binding is read again on each request, so a disconnect stops the next one,
and an entry named like an operator server in any ASCII case gets no token at
any request. The connection's fetch refuses every request outside a Run
attempt of an `owner` or `agent` origin except the close, which carries no
token, and the client set runs no reconnect timer or periodic discovery.

The OAuth callback page (`/oauth/mcp/callback`, and the same page under each
issuer segment) is outside the sign-in redirect and sees the `code`, the
`state`, and the `iss` in its query. Its completion value also carries the
path segment, and the waiting login refuses a callback on any path but its own
redirect URI before it sends the code anywhere. This closes the mix-up in
which hostile metadata names its own issuer, points the authorization endpoint
at an honest server, and receives the code at its token endpoint: the honest
server refuses the hostile issuer's redirect URI, and a relayed request lands
on the honest issuer's path, which the login did not record. When the attacker
has registered the hostile issuer's redirect URI at the honest server, the
origin rule for registered clients above refuses the login, or, with `iss`
support, the honest server's `iss` refuses the callback. The callback page
removes the
query on load, sends `Referrer-Policy: no-referrer`, `Cache-Control: no-store`,
and a Content-Security-Policy, and is dropped from Sentry traces, scrubbed from
Sentry events, and never installs session replay. For an installation login it
shows a completion value and sends nothing to the API. For an owner login it
sends the callback only to the API origin, which its Content-Security-Policy
names, and shows the result, never a completion value or the `code`. A leaked authorization
URL lets someone else authorize and read a completion value, but only the
waiting command can redeem it, so no grant is stored. Accepted risk: a
completion value pasted into a shared terminal or chat can be redeemed by anyone
who reads it before the login expires or is used. The command accepts one value
and the value is bound to the `state` and the PKCE verifier, so the window is
the 10 minutes of the login.

The hub uses the installation grant for an operator server: only the hub
process reads it. The connection fetch reads the grant before each request,
sends the token only to the origin of the recorded resource, and never follows
a redirect, so a server cannot send the token on. Stead refreshes under the
shared lease and the exchange marker and never sends a refresh token again
after a request that may have been delivered. A request rejected after a
refresh is lost access: the version that the request carried gets
`needs_login` by a conditional write, so a newer login is not marked. The
access token and the refresh token join the protected values when Stead reads
them, and the connection reads that set at each use, so a refreshed token is
redacted from results, logs, and errors. A library `auth()` is never called,
because it refreshes with no lease. Every owner shares the installation grant,
so any owner's tool call reaches the server with the operator's identity at the
server; the operator accepts that when the server is configured. The
`403 insufficient_scope` challenge records its scope only when it follows the
scope syntax of RFC 6749 and fits 1,024 characters.

An owner-declared server runs only on the hub and only in Run attempts of its
owner whose origin is `owner` or `agent` and whose mode is not `read-only`.
Each request to its URL passes MCP address admission with no private-host
exemption, in every mode, and follows no redirect. Its header value goes only
to the declared origin, inside an attempt, and joins the server's protected
values; a value the purge removed is never sent again. A Run of another owner
reads none of its declarations, header values, or grants.

Owned by [MCP tools](operator/mcp-tools.md#workspace-mcp) and the
[`mcp-tools`](../../openspec/specs/mcp-tools/spec.md) capability.

### Content to model context

User messages, checkpoints, and tool or retrieval results are model input.
They cannot select tenant identity, top-level instructions, tool availability,
or access scope.

- Each attempt composes the system prompt and tool declarations itself.
  Stored system-role rows never replay.
- Stead neutralizes its reserved delimiters on the user and tool rails, so
  content cannot forge a context item.
- Knowledge, recall, and recency digest results carry an untrusted-content
  notice. Web reads carry none, and the `read` tool description marks web
  content as untrusted. Machine file reads carry neither.
- Web reads judge every request at the address it dials and pin the
  connection to that address. The `read` permission group is the only network
  boundary for web reads.

Owned by [SPEC.md §28](../../SPEC.md#28-model-input-trust-boundary), the
[`context-injection`](../../openspec/specs/context-injection/spec.md)
capability, and [web reads](operator/web-read.md#threat-model).

### Credentials

- Stored Credentials are encrypted with AES-256-GCM. The associated data binds
  each ciphertext to its row, so a copied ciphertext does not decrypt.
- The first Credential key encrypts. Any listed key decrypts.
- A refresh lease lets one process exchange a refresh token at a time.
- Configured and stored secret values join a redaction set before Stead sends,
  logs, or stores output that could contain them.
- Stead never writes a resolved secret value into logs, errors, model
  context, receipts, or owner output itself. Tool output that prints one is
  redacted on a best-effort basis, as the accepted risks below say.
- An owner Credential, such as an owner MCP grant, is visible only in a
  transaction with that owner's identity, under enabled and forced row-level
  security. No identity sees no owner row, and the installation's system lane
  alone sees none either. Owner grant requests always run as the owner from
  the session.
- Owner OAuth login rows and grant bindings are visible only to their owner,
  under enabled and forced row-level security with no system policy. A
  transaction with no identity sees none.
- Owner-declared servers and the declaration generation of each owner are
  visible only to their owner the same way. A header value is an owner
  Credential row, sealed with the origin of its URL, so a row moved to another
  origin or owner fails to decrypt. No read returns it, and it joins the
  protected values when it is saved. Only a new value moves it to another
  origin. A declaration references its header row by id, and that reference is
  not scoped by owner in the database: a row of another owner that names the
  id still reads nothing under its own identity.
- Two operator commands are the only system-lane exceptions, each behind its own
  transaction-local marker. Key rotation reads and re-encrypts owner rows and
  can neither insert nor delete one. The purge of rows of a removed key is a
  database function that refuses under an owner identity or the system
  marker, matches the key id only, and returns counts for each kind. Both
  report owner rows only as counts. The startup key check reads key ids
  through an aggregate that returns nothing else. Code that runs as the
  database role of the installation can still set any marker or identity:
  row-level security here stops a wrong scope in Stead's own code, not a
  compromised process.

Owned by [Credential store](operator/credential-store.md), the
[`credential-store`](../../openspec/specs/credential-store/spec.md) and
[`instance-config`](../../openspec/specs/instance-config/spec.md)
capabilities, and
[bash output redaction](operator/native-files.md#credential-redaction-in-bash-output).

### Installation to model provider

Each configured provider receives the full model input of the requests it
serves: system prompt, messages, and tool results. When Sentry is configured,
it receives model traffic in full. Stead has no per-model privacy or consent
setting.

An operator who enables ranking for `glob` allows a separate rank provider to
receive admitted path names and entry kinds, the pattern, and the objective.
See [rank model disclosure](operator/decisions.md#what-naming-a-model-discloses).

Owned by [observability](operator/observability.md#data-sent).

## Accepted risks

Stead does not defend against these today. Each one is a known gap, and a
report that only restates one is not a vulnerability. The owning page records
the detail.

- **One owner's header value is redacted for every owner.** A saved header
  value of at least 16 characters and an estimated 64 bits joins the
  process-wide protected values, so the same text in another owner's tool
  result is redacted too, and the set only grows until the process restarts.
  A value joins only after its declaration is saved. The `code` of a login
  that the owner started, and the tokens and client secret that its
  authorization server returns, join the same way. This hides output; it
  reveals nothing. A shorter value is redacted only in what its own server
  returns.
- **Administrators read report text from every owner's Chats.** The assistant
  writes a report during an owner's Run, so its description can repeat what the
  Chat contained. The tool description tells the model to leave out secrets,
  personal data, and quoted messages, and Stead replaces configured credential
  values; neither is a guarantee. Administration shows the owner, the Chat and
  Run ids, and the description, and never a Chat title or message. The database
  admits this read through a policy for `SELECT` only. **Settings → Reports**
  tells the owner, who can delete a report. An operator stops new reports with
  `tools.permissions.report: false`, and closes the read with an empty
  `adminUserIds`.
- **No Sandbox ships.** `bash`, stdio MCP servers, and Workspace MCP servers
  run with the full authority of the executor's OS user, host included.
- **A `command` allow rule does not cover `env`.** A `bash` call can set
  variables such as `BASH_ENV` or `GIT_SSH_COMMAND` that make an allowed
  command run other code, and no rule can match a variable name. An allow rule
  on `command`, even an exact one, does not confine `bash`.
- **Users on one Machine share its OS user.** They can read and change each
  other's files, instructions, and MCP configuration on that Machine. One SSH
  identity is shared the same way.
- **A stolen session token reveals the password rule that failed.** A holder
  can read `passwordCheck` and learn, for example, that the owner's password
  is breached. A stolen token already exposes the account's data, and sign-in
  stays rate limited.
- **`bypass` lets content steer every admitted tool.** A fetched page can lead
  the model into any call the tool catalog and the remaining gates admit.
- **`read-only` is not an egress control.** A web `read` or `web_search` can
  carry data out in a URL or a DNS name. `read-only` refuses every MCP tool,
  so MCP egress applies only in modes that admit MCP calls.
- **The Workspace pin does not confine processes.** It checks paths before
  dispatch only. A path change after the check, or a symlink, is outside it.
- **The Workspace pin does not follow a message to another Chat.** It restricts
  the tools of its own Chat. A Chat with a pin can ask a Chat without one to
  change files or run commands.
- **Injected text in one Chat can direct another Chat of the same owner.** A Run
  that reads hostile text can send a message. The recipient Chat acts on it with
  its own Workspace. A write back or its final reply can go to the sender. The
  permission mode of the started Run bounds writes and shell commands. It does
  not bound reads.
- **A monitor is outside the mode limit of a message.** A Run that a
  Chat-to-Chat message started can arm a monitor. The Run that the monitor
  starts takes the mode the owner last accepted in that Chat, with `bypass` as
  `default`, and it has the message in its history. The final reply of a
  `read-only` Run can thus lead to a `default` Run. A monitor that a Run of the
  owner armed earlier in that Chat has the same result. Its next Run has the
  message in its history, and no message-started Run armed it
  ([#2496](https://github.com/usestead/stead/issues/2496)).
- **Entering a writable Workspace equals code execution.** Any tool that can
  write a repository's `.mcp.json` can start a server on the next entry.
- **The host daemon runs as the worker's OS user** unless the operator runs it
  as a separate user. It can read files and process environments that user
  can read.
- **Redaction is best-effort.** Short or low-entropy values, URL parts,
  escaped forms, and command arguments are not redacted.
- **Web address admission is not a network sandbox.** A public host that
  proxies to an internal service passes it. Host `bash` keeps the worker's
  network access.
- **No interactive approval ships.** A permission group allows or rejects. It
  never asks the owner.
- **`mcpOwnerServers.allowCalls` trusts every owner-declared server.** With it
  on, a declared server can run any of its tools in its owner's Runs with that
  owner's grant or header value and no permission group. It never covers an
  operator or Workspace server, and it allows nothing in a `read-only` Run.
- **The installation GitHub token reads for every owner.** `read` and
  `monitor` send the one `github.token` for every owner, so any owner reaches
  what that token can read, private repositories included. The shared
  pull request observations and poll leases hold those facts without an owner
  column. Forced RLS admits only the GitHub system lane to them, and each
  Chat sees a snapshot only after its own `read` admission of the URL. Run a
  single-owner installation, or a token limited to repositories every owner
  may read, until owner Credentials replace the installation token
  ([#2273](https://github.com/usestead/stead/issues/2273)).
  The Chat links list reads pull request status with the same token: the
  title, the state, the line counts, and the CI rollup of each link that
  `read` admits in `default` mode, before the request and again for the URL
  GitHub returns. The title is author-controlled text; the web renders it
  as plain text, and status never enters model context. Each API process
  sends at most one status request per Chat a minute, plus one each time
  the Chat's set of links changes, and none during a rate limit wait it
  knows. With N API processes the bound is N times that, and many open
  Chats add up, so status reads draw on the budget that every owner's
  monitors share.
- **Telegram reads each message of a bot chat.** Bot chats have no end-to-end
  encryption. The operator page and Settings say so before an owner links.
- **A leaked Telegram link gives the access of its owner.** The person who
  opens it within its 10 minutes can link their own account. Settings then
  shows their name, and the owner can remove the link.
- **A repository at a bound root inherits its binding.** A grant binding names
  the Machine, the root path, and the entry digest, not the repository. A
  different repository checked out at a bound root with an identical entry
  uses the grant with no new confirmation. It reaches only the server the
  owner approved, with the same URL and scope.
- **A purge keeps grant bindings.** `credential:rotate-keys --purge-missing`
  deletes owner grants of a removed key and leaves their grant bindings. A
  binding confirmed after the operator put a new key first, whose grant stayed
  under the removed key, then applies to the next login of that key with no
  new confirmation. A binding whose digest used the removed key is already
  void.

## Combined risks

Some risks appear only when several accepted risks hold at once. Review a
configuration for these combinations, not only for each setting alone.

- **Shared Machine plus Workspace MCP.** Users who can enter Workspaces on one
  Machine can start each other's repository servers as that Machine's OS user.
- **`bypass` plus a writable Workspace.** Content the model reads can write a
  `.mcp.json` file, and the next Workspace entry starts it without a Sandbox.
- **Whole-tool `read` allow plus any secret in context.** A fetched page can
  ask the model to put the secret in a URL, and the read sends it out.
- **Host Machine as the worker's OS user plus `bash`.** A command can read
  the worker process environment and the files that user can read. That is
  where provider keys and Credential keys usually live.

## Prompt injection

Stead assumes that injected content can control the model. A prompt
injection is a vulnerability only when it crosses a boundary above: it reaches
another user's data, runs a tool call the gates should reject, or exposes a
secret Stead holds. An injection that makes the model misbehave within the
owner's own authority is a model-quality issue.

Prompt framing, such as the untrusted-content notice, lowers the success rate.
It is not enforcement, and no gate depends on it.
