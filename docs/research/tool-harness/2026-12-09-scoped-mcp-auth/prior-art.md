---
type: Research
title: "Per-user MCP OAuth grants in LibreChat, LiteLLM, OpenClaw and Open WebUI"
description: "Source reading of four multi-user products: who holds an MCP OAuth grant, how it is keyed, what happens when a server changes, and what the model sees when no grant exists."
tags:
  - mcp
  - oauth
  - credentials
  - multi-user
status: draft
summary: "All four products key per-user MCP OAuth grants by user and server. LiteLLM purges grants when the minted-for facts change, OpenClaw orphans them through a URL-hashed key, and none relays OAuth to a server on a user's remote machine."
read_when:
  - designing who holds an MCP OAuth grant and how it is keyed
  - deciding what a grant is bound to and what invalidates it
  - deciding what the model sees for a server with no grant
generated:
  by: "claude-opus-5.5"
  at: 2026-12-09
observed:
  date: 2026-12-09
  revisions:
    librechat: 5ced58e
    litellm: c68d3cf4
    openclaw: 09e07cd7d
    open-webui: f8e9e6c
sources:
  - id: librechat
    resource: "https://github.com/danny-avila/LibreChat/tree/5ced58e"
    title: "LibreChat at 5ced58e"
  - id: litellm
    resource: "https://github.com/BerriAI/litellm/tree/c68d3cf4"
    title: "LiteLLM at c68d3cf4"
  - id: openclaw
    resource: "https://github.com/openclaw/openclaw/tree/09e07cd7d"
    title: "OpenClaw at 09e07cd7d"
  - id: open-webui
    resource: "https://github.com/open-webui/open-webui/tree/f8e9e6c"
    title: "Open WebUI at f8e9e6c"
---

# Per-user MCP OAuth grants in four multi-user products

This study reads the default branch of four products at the pinned revisions:
LibreChat,[^librechat] LiteLLM,[^litellm] OpenClaw[^openclaw] and Open WebUI.[^open-webui]
It runs none of them. The LiteLLM documentation site is not in its repository, so
LiteLLM claims rest on code alone. Paths are relative to each repository root.
[OpenClaw](../../harnesses/openclaw.md) is the project's primary reference for
broader product behavior.

## Comparison

|                           | LibreChat                                                                                                                | LiteLLM proxy                                                                                                                     | OpenClaw                                                                                                       | Open WebUI                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Declared where            | `librechat.yaml` `mcpServers`, admin config profiles that merge over it, user-created database servers with ACL, plugins | `config.yaml` `mcp_servers` or the `LiteLLM_MCPServerTable` table through `/v1/mcp/server`. User submissions need admin approval. | Gateway `mcp.servers`. Plugins can declare servers.                                                            | Admin-only `tool_server.connections` of type `mcp`, with per-connection `access_grants` |
| Grant holder              | Per user                                                                                                                 | Per user (`oauth2_flow: authorization_code`) or one shared machine-to-machine grant (`client_credentials`), per server            | Default: one shared operator grant. Opt-in `oauth.identity: "per-requester"` gives one per channel sender.     | Per user for all three `oauth_2.1*` auth types. No shared mode.                         |
| Grant key                 | tenant, userId, `mcp:<serverName>`                                                                                       | `(user_id, server_id)` unique, with a UUID server id                                                                              | `<name>-<sha256(name NUL url)[:16]>`, plus `-r-<hash(channel, agentAccountId, senderId)>` per requester        | `(user_id, provider)` with provider `mcp:<server_id>`                                   |
| OAuth client              | One registration per user, stored beside the tokens                                                                      | One client configured on the server row                                                                                           | One registration per store key, so one per requester in that mode                                              | One registration per connection, shared by all users                                    |
| Server URL changes        | Key unchanged. In-flight flows end `server_changed`. Token reuse is gated by `credential_set_id`.                        | Any change to URL, endpoints, client, scopes or flow purges all per-user tokens                                                   | Key includes the URL, so the old grant is orphaned and the server reads as not signed in                       | No purge found. The old token goes to the new URL until it fails.                       |
| Not connected             | Tool kept. A synthetic login step prompts the user in the chat stream.                                                   | Call fails with 401 `Authorization required`. Listing reports `auth_required`.                                                    | Account tools withheld from the model. The reply carries a sign-in button and the URL never enters model text. | Connect raises 401 `Auth required`. The UI marks the tool and offers reconnect.         |
| Background use            | Stored refreshable grants work unattended. Grants that need consent fail with `mcp_reauth_required`.                     | No schedule feature. A key bound to a user would resolve that user's token (inference, low confidence).                           | Shared grant works. Scheduled work and subagents do not inherit a person's account.                            | Automations call `connect_mcp_server` as the owner with the stored session (moderate)   |
| Remote machine plus OAuth | Not found                                                                                                                | `stdio` is off unless `LITELLM_ENABLE_MCP_STDIO=true` and runs on the proxy                                                       | The node host skips OAuth servers with "OAuth is not supported"                                                | Tether services use `auth_type: none`                                                   |

## LibreChat

- Declaration. `packages/api/src/mcp/registry/MCPServersRegistry.ts` layers a YAML cache, a config-tier overlay and user database servers with ACL. Profiles can hide a server per role, group or user but cannot delete a YAML server.
- Grant. The token store writes `type: 'mcp_oauth'` rows with identifier `mcp:<serverName>`, plus `:refresh` and `:client`, by `userId` (`packages/api/src/mcp/oauth/tokens.ts`). The `:client` row holds the user's own client registration. Lease and flow ids are `[tenantId, userId, serverName]`. Flows owned by the user `system` are refused over HTTP.
- Redirect. The handler re-registers the client when the stored `redirect_uris` entry differs from the current redirect URI (`packages/api/src/mcp/oauth/handler.ts`).
- URL change. Every flow step re-resolves the principal's server definition and ends `server_changed` on a generation mismatch (`oauth/target.ts`, `oauth/cleanup.ts`). The stored token is keyed by name only and reuse is gated by `credential_set_id`. No purge on URL edit was found. Deletion of a server does purge.
- Not connected. `oauth/events.ts` builds a synthetic `step_oauth_login_<server>` tool call in the stream. Unattended callers get `OAuthPromptUnattendedError` with code `mcp_reauth_required` (`oauth/unattended.ts`).
- Background. `packages/api/src/schedules/README.md` states that stored refreshable grants work unattended. A grant that needs consent stops the schedule and disables it. By default a non-ready server is skipped and the run proceeds without its tools.
- Confidence. High on keying and schedules. Moderate on URL change, because not every path was read.

## LiteLLM proxy

- Declaration. `litellm/proxy/schema.prisma` defines `LiteLLM_MCPServerTable` with `url`, `auth_type`, `oauth2_flow`, `issuer`, `authorization_url`, `token_url`, `is_byok`, `allow_all_keys`, `mcp_access_groups` and `oauth_identity_binding`. Keys and teams carry `mcp_servers` and `mcp_access_groups`. CRUD lives in `proxy/management_endpoints/mcp_management_endpoints.py`.
- Grant. `oauth2_flow` is `client_credentials` for one gateway-wide token or `authorization_code` for a per-user grant where the gateway is the OAuth client. Token exchange (RFC 8693), ID-JAG and passthrough also exist.
- Key. `LiteLLM_MCPUserCredentials` has `@@unique([user_id, server_id])`. The optional `oauth_identity_binding` checks that the upstream OIDC principal equals the LiteLLM caller before it stores a token (`proxy/mcp_server/oauth_identity_binding.py`).
- URL change. This is the strongest of the four. `mcp_management_endpoints.py` compares `mcp_oauth_token_identity` (`proxy/mcp_server/db.py`) before and after an edit. The identity covers URL, upstream resource, auth type, flow, authorization server endpoints, client id and secret, and scopes. A difference calls `purge_user_oauth_credentials_for_server` so the next call re-authorizes.
- Not connected. `fetch_token_result` returns `Authorization required: complete the OAuth flow for this server.` (`outbound_credentials/oauth_token_store.py`). Listings map it to a per-server `auth_required`.
- Remote machine. `stdio` runs on the proxy only and is off by default (`proxy/mcp_server/stdio_gate.py`). No relay to a user's machine was found.

## OpenClaw

- Declaration. `mcp.servers` in the gateway config. It is a single-owner product with no team scope.
- Grant. `docs/cli/mcp/transports.md` says OAuth credentials are shared by default. `oauth.identity: "per-requester"` gives each authenticated sender an account. It needs an HTTP URL and `gateway.publicOrigin` and cannot combine with `oauth.authProfileId` (`src/config/zod-schema.mcp-server.ts`).
- Key. `src/agents/mcp-oauth-identity.ts` builds the operator store key from name and URL hash and appends a requester hash. The session id is deliberately excluded because it would leak credentials across principals or strand stored rows. The store row holds `clientInformation`, `redirectUrl` and a rotating-grant `refreshClaim` (`src/agents/mcp-oauth-store.types.ts`).
- URL change. The URL is in the key hash, so the old row is orphaned and the server reads as not signed in. No automatic deletion was found (moderate).
- Connect. The owner asks in a direct chat, uses the Control UI, or runs `openclaw mcp login`. Shared buttons are never posted in group chats and the sign-in URL never reaches model text. In per-requester mode the sender receives a single-use bearer link, and the docs warn that any participant who opens it binds their own account.
- Not connected. The shared server's account tools are withheld instead of failing the turn.
- Background. `docs/cli/mcp/control-ui.md` says scheduled work and subagents do not inherit a person's account.
- Remote machine. `src/node-host/mcp.ts` skips servers with `auth: oauth` on a headless node host. Confidence is high.

## Open WebUI

- Declaration. Admin config `tool_server.connections`, with the verify and register routes behind `get_admin_user`. No user-authored MCP servers were found. An empty `access_grants` means admin-only (`utils/access_control/__init__.py`).
- Grant. `build_tool_server_headers` in `backend/open_webui/utils/tools.py` fetches the token for `(user.id, 'mcp:<server_id>')`. The auth types are `oauth_2.1`, `oauth_2.1_static` and `oauth_2.1_cimd`. `system_oauth` forwards the user's own single sign-on token.
- Client. The registration is stored encrypted on the connection as `info.oauth_client_info` (`main.py`), so every user of that connection shares one client. The redirect URI is `<base>/oauth/clients/<client_id>/callback`, the same for all users (`utils/oauth.py`).
- Key. Table `oauth_session` with index `(user_id, provider)`. A failed refresh deletes the session.
- URL change. `main.py` re-registers the client from the connection's current URL. No purge of user sessions was found because `delete_sessions_by_provider` is defined but unused (moderate).
- Not connected. `connect_mcp_server` raises 401 `Auth required`.
- Background. `utils/automations.py` runs `connect_mcp_server` as the automation owner with the stored session (moderate).
- Remote machine. Tether MCP entries use `auth_type: 'none'` over a reverse connection. OAuth for them was not found.

## What carries over to Stead

- F1. All four key the grant by principal and server identity. Only LiteLLM binds invalidation to what the token was minted for, and OpenClaw gets the same effect by hashing the URL into the key. Stead's [issuer, resource and server-entry binding](https://github.com/usestead/stead/issues/1850) belongs on that side.
- F2. Shared or per-user is a per-server choice in LiteLLM and OpenClaw. LibreChat and Open WebUI always hold per-user grants.
- F3. Only LibreChat states an unattended contract: a stored refreshable grant works, and one that needs consent fails closed.
- F4. OpenClaw withholds the tool until connected. LibreChat shows a login step. LiteLLM and Open WebUI fail the call.
- F5. Client registrations differ from grants. Open WebUI and LiteLLM hold one client per server for all users. LibreChat and OpenClaw per-requester register one client per principal. See [OAuth client identity](./oauth-client-identity.md).
- F6. No product relays OAuth to a server on a user's remote machine. OpenClaw and LiteLLM refuse it explicitly.

[^librechat]: [LibreChat at 5ced58e](https://github.com/danny-avila/LibreChat/tree/5ced58e).

[^litellm]: [LiteLLM at c68d3cf4](https://github.com/BerriAI/litellm/tree/c68d3cf4).

[^openclaw]: [OpenClaw at 09e07cd7d](https://github.com/openclaw/openclaw/tree/09e07cd7d).

[^open-webui]: [Open WebUI at f8e9e6c](https://github.com/open-webui/open-webui/tree/f8e9e6c).
