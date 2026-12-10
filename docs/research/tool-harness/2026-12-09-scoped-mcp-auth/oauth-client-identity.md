---
type: Research
title: "OAuth client identity when many Owners authorize against one server"
description: "Whether Stead registers one OAuth client per installation and issuer or one per Owner, across client ID metadata documents, dynamic registration and operator-configured clients, with the shared callback and the installed library checked."
tags:
  - mcp
  - oauth
  - client-registration
  - credentials
status: draft
summary: "Register one OAuth client per installation and issuer, shared by the operator flow and every Owner flow. Grants stay per Owner. The installation callback serves web-started flows when a server-side attempt record binds state to the Owner. The SDK's client information hook can supply a shared record."
read_when:
  - deciding how Stead identifies itself to an MCP authorization server
  - writing the proposal for Owner grants on remote MCP servers
  - choosing between client ID metadata documents, dynamic registration and a configured client
generated:
  by: "claude-opus-5.5"
  at: 2026-12-09
observed:
  date: 2026-12-09
  revisions:
    stead: 5912aa0aba
    modelcontextprotocol-sdk: 1.32.0
    ai-sdk-mcp: 1.0.71
    librechat: 5ced58ed657d322aa3809b69e16ab506de921392
    litellm: c68d3cf45f8adb44c96b1c8d4d4e8a5810270bf7
    openclaw: 09e07cd7d2548ee33740b31db5868cbf67038c7f
    open-webui: f8e9e6cef585b4bb83029d717ac4bef47ddb2a28
    kc-docs: 07fdad35f7ec0fbed18a3cb73401f38695de20f5
sources:
  - id: mcp-auth
    resource: "https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization"
    title: "MCP authorization, revision 2026-07-28"
  - id: mcp-registration
    resource: "https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration"
    title: "MCP client registration, revision 2026-07-28"
  - id: mcp-security
    resource: "https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations"
    title: "MCP authorization security considerations, revision 2026-07-28"
  - id: sdk
    resource: "https://www.npmjs.com/package/@modelcontextprotocol/sdk/v/1.32.0"
    title: "@modelcontextprotocol/sdk 1.32.0, dist/esm/client/auth.d.ts and auth.js"
  - id: keycloak-max-clients
    resource: "https://github.com/keycloak/keycloak/blob/07fdad35f7ec0fbed18a3cb73401f38695de20f5/docs/guides/securing-apps/client-registration.adoc#L218"
    title: "Keycloak client registration guide, Max Clients Policy"
  - id: auth0-dcr
    resource: "https://auth0.com/docs/get-started/applications/dynamic-client-registration"
    title: "Auth0 Dynamic Client Registration"
  - id: lc-tokens
    resource: "https://github.com/danny-avila/LibreChat/blob/5ced58ed657d322aa3809b69e16ab506de921392/packages/api/src/mcp/oauth/tokens.ts#L431-L435"
    title: "LibreChat token store keys"
  - id: lc-handler
    resource: "https://github.com/danny-avila/LibreChat/blob/5ced58ed657d322aa3809b69e16ab506de921392/packages/api/src/mcp/oauth/handler.ts#L1076-L1090"
    title: "LibreChat redirect and client reuse check"
  - id: ll-schema
    resource: "https://github.com/BerriAI/litellm/blob/c68d3cf45f8adb44c96b1c8d4d4e8a5810270bf7/litellm/proxy/schema.prisma#L660-L669"
    title: "LiteLLM per-user credentials table"
  - id: ll-identity
    resource: "https://github.com/BerriAI/litellm/blob/c68d3cf45f8adb44c96b1c8d4d4e8a5810270bf7/litellm/proxy/mcp_server/db.py#L2274-L2308"
    title: "LiteLLM mcp_oauth_token_identity"
  - id: oc-requester
    resource: "https://github.com/openclaw/openclaw/blob/09e07cd7d2548ee33740b31db5868cbf67038c7f/src/agents/mcp-oauth-identity.ts#L80-L93"
    title: "OpenClaw requester suffix"
  - id: oc-types
    resource: "https://github.com/openclaw/openclaw/blob/09e07cd7d2548ee33740b31db5868cbf67038c7f/src/agents/mcp-oauth-store.types.ts#L12-L21"
    title: "OpenClaw store row fields"
  - id: ow-main
    resource: "https://github.com/open-webui/open-webui/blob/f8e9e6cef585b4bb83029d717ac4bef47ddb2a28/backend/open_webui/main.py#L688-L701"
    title: "Open WebUI client registration per connection"
  - id: ow-oauth
    resource: "https://github.com/open-webui/open-webui/blob/f8e9e6cef585b4bb83029d717ac4bef47ddb2a28/backend/open_webui/utils/oauth.py#L600-L607"
    title: "Open WebUI shared redirect URI"
  - id: issue-1860
    resource: "https://github.com/usestead/stead/issues/1860"
    title: "MCP OAuth client: library, client identity, and callback"
  - id: issue-1852
    resource: "https://github.com/usestead/stead/issues/1852"
    title: "MCP OAuth client library comparison comment"
---

# OAuth client identity when many Owners authorize against one server

This answers [#2293](https://github.com/usestead/stead/issues/2293) for the map
[Owner-scoped MCP server authorization](https://github.com/usestead/stead/issues/2290).
It reuses the decisions of [#1860](https://github.com/usestead/stead/issues/1860)
and does not reopen them.[^issue-1860] Product prior art is in [prior-art.md](./prior-art.md).

## Recommendation

Hold one OAuth client registration per installation and authorization server
issuer. The operator flow and every Owner flow against that issuer present the
same `client_id`. Grants stay separate: each Owner has their own tokens, bound
to issuer, resource and server entry. Confidence: high that the client belongs to the installation and issuer, because the specification keys credentials by issuer. Moderate on shared use by all Owners, because no source read states a server limit either way.

- D1. The client identity is installation state, not Owner state. An Owner Credential holds tokens only. This keeps the map's rule that a Credential belongs to the installation or to one Owner and adds no third holder, because a client registration identifies Stead and is not a secret that grants access to an Owner's data.
- D2. Registration follows the selection order of [#1860](https://github.com/usestead/stead/issues/1860) and the specification: a configured client for that issuer, then a client ID metadata document when the server advertises support and the installation origin is public HTTPS, then dynamic registration, then guidance to the operator.
- D3. The unit of reuse is the issuer, not the MCP server. Two MCP servers behind one authorization server share the registration, which matches the specification's rule that credentials are keyed by `issuer`.
- D4. An operator-configured client is keyed by issuer too, and a server entry can name one explicitly. Owners never supply a client for an installation-declared server.

## Alternatives

|     | Shape                                                                               | Verdict                                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1  | One client per installation and issuer, shared by operator and Owners (recommended) | Matches Open WebUI and LiteLLM. One registration, one redirect URI, no per-Owner growth.                                                                                                 |
| O2  | One client per Owner and issuer                                                     | Matches LibreChat and per-requester OpenClaw. Multiplies registrations against server caps, and each needs cleanup. No benefit found.                                                    |
| O3  | One client per MCP server entry                                                     | Duplicates registrations when two servers share an issuer, and breaks the issuer-keyed rule.                                                                                             |
| O4  | Separate clients for operator flow and Owner flows                                  | Doubles registrations per issuer for no isolation gain, because tokens are already separate. Reconsider only if an authorization server needs different scopes or redirect URIs per use. |

## Evidence

### The specification binds credentials to the issuer, not to a user

Revision 2026-07-28 says clients that persist pre-registered or dynamically
registered credentials must key them by the authorization server's `issuer` and
must not reuse them with a different server.[^mcp-registration] It does not say a
client serves one user. Client ID metadata document identifiers are portable
across servers because the server resolves the HTTPS URL on demand.[^mcp-registration]

The priority order for clients that support all options is pre-registered
information, then client ID metadata documents when the server sets
`client_id_metadata_document_supported`, then dynamic registration when it
publishes `registration_endpoint`, then a prompt.[^mcp-registration] Dynamic
registration is deprecated in this revision and stays for at least twelve months.[^mcp-registration]

The confused deputy rule requires per-client consent for proxies that use a
static client ID in front of a third-party server.[^mcp-security] It targets MCP servers acting as OAuth proxies. It does not constrain Stead, which is the client, but it explains why shared client IDs are normal and why consent stays per user at the authorization server.

### Redirect rules shape what can be shared

All redirect URIs must be `localhost` or HTTPS.[^mcp-security] Servers must compare redirect URIs exactly against registered values.[^mcp-security] A client ID metadata document must list `redirect_uris` and its `client_id` must equal the document URL.[^mcp-registration]

One consequence: a single shared redirect URI cannot carry the Owner. The Owner must live in server-side attempt state keyed by `state`. This is also what Open WebUI does, with one callback per connection for all users.

A second consequence: a plain-HTTP installation reachable only by LAN name cannot register a non-loopback redirect URI with a conforming server. The decision in [#1860](https://github.com/usestead/stead/issues/1860) already accepts incompatibility guidance for private installations.

### Registration mechanisms compared for many Owners

| Mechanism                   | One client for many Owners                                     | Constraint found                                                                                                                                                                                                                                                                                                     |
| --------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client ID metadata document | Natural. The `client_id` is a URL and holds no per-user state. | Needs a public HTTPS document with a path. The server must advertise support. Fails on LAN-only installations.[^issue-1852]                                                                                                                                                                                          |
| Dynamic registration        | Works once per issuer. Per Owner would register repeatedly.    | Servers throttle and cap it. Auth0 limits `/oidc/register` to 5 requests per second per tenant and ships it disabled.[^auth0-dcr] Keycloak documents a default cap of 200 anonymous registrations per realm.[^keycloak-max-clients] OIDC servers apply `application_type` rules to redirect URIs.[^mcp-registration] |
| Operator-configured client  | Natural. One `client_id` and optional secret per issuer.       | Requires the operator to register Stead with the server. Always works.                                                                                                                                                                                                                                               |

I found no authorization server that limits or rejects one client serving many
users. Per-client user caps did not appear in any source read, and consent is
recorded per user and client by design. Confidence that none exists in common
servers: low, because vendor documentation was sampled and not exhaustively
searched. The documented limits all fall on registration count, which favors one
client per issuer.

### Product behavior

- Open WebUI stores one encrypted client registration on each connection and gives all users the same redirect URI.[^ow-main][^ow-oauth]
- LiteLLM holds one client on the server row and keys only the tokens per user.[^ll-schema][^ll-identity]
- LibreChat stores a `:client` row per user, so it registers once per user.[^lc-tokens]
- OpenClaw stores `clientInformation` in each store, so per-requester mode registers once per sender.[^oc-types][^oc-requester]

The per-user designs exist because those products store client information beside the token, not because a server required it. No source read gives a server-side reason.

### The installation callback serves web-started Owner flows

[#1860](https://github.com/usestead/stead/issues/1860) selected a browser-reachable
installation callback as the default for remote deployments and records that the
callback is a protocol endpoint, not a CLI API. Nothing in the specification ties
a callback to the surface that started the flow. A flow started from the web fits
if these hold:

- A server-side attempt record, created by an authenticated start request, binds `state` to Owner, server entry, issuer, resource, PKCE verifier and expiry. The callback looks the record up by `state` and consumes it once. The callback never takes the Owner from a request parameter.
- The recorded issuer is compared with the `iss` response parameter before the code goes to a token endpoint, as the specification requires.[^mcp-auth]
- Stead's session transport accepts a bearer header or a cookie, with the bearer winning (`apps/api/src/auth/request-token.ts`). A top-level redirect from the authorization server carries only a cookie, and only when its attributes allow the cross-site navigation. The callback must therefore not require a session. A proposal should decide whether to compare a present cookie session with the attempt's Owner, and must verify the cookie attributes first.
- After the exchange, the callback redirects the browser to the web origin. The web app is a separate client of the API, so the start request returns the authorization URL and the page navigates to it.

Confidence: moderate. I read the callback decision and the session code but did
not run a flow.

### The installed client library

`apps/api` depends on `@ai-sdk/mcp` 1.0.71, pinned in the pnpm catalog. Its
`OAuthClientProvider` has `clientInformation()` and `saveClientInformation()`
and no issuer field, `clientMetadataUrl` or discovery state. [#1852](https://github.com/usestead/stead/issues/1852)
records that it supports dynamic registration only and never validates `iss`.[^issue-1852]

`@modelcontextprotocol/sdk` 1.32.0 is in the catalog and used by
`packages/mcp-workspace`, not by `apps/api`. Its provider interface fits a shared
client:[^sdk]

- One provider instance represents one session, so a provider for an Owner and server returns `clientInformation()` from the installation-held record. The SDK does not require per-session client storage.
- Client information and tokens carry an `issuer` stamp. The SDK returns client information stamped for a different server as absent, then registers again, or throws when it cannot register. This enforces the issuer binding of D3.
- `clientMetadataUrl` enables client ID metadata documents when the server advertises support, and the SDK falls back to dynamic registration through `saveClientInformation`.
- `auth()` keys the issuer on the authorization server URL used for discovery, not on `metadata.issuer`.
- Per [#1852](https://github.com/usestead/stead/issues/1852), 1.32.0 drops `resource` when no resource metadata exists and has no `iss` check at the callback. The proposal must supply both.

I did not verify that 1.32.0 implements revision 2026-07-28 end to end.

## What a proposal must verify

- Q1. Concurrent first use: two Owners starting a flow against a new issuer must produce one dynamic registration. `saveClientInformation` writes shared state, so it needs a single-flight guard.
- Q2. Redirect URI change: the registered `redirect_uris` entry must match the current installation callback. LibreChat re-registers on mismatch.[^lc-handler] Decide how a changed `WEB_ORIGIN` invalidates stored registrations.
- Q3. Revocation scope: deleting a shared client at the authorization server ends every grant for that issuer at once. Decide what the operator sees and how Owners learn they must reconnect.
- Q4. Secrets: a configured confidential client has a secret that belongs to the installation Credential store. The Owner flow must read it without exposing it to Owners.
- Q5. Library choice: whether `apps/api` adopts `@modelcontextprotocol/sdk` for authorization and how it coexists with `@ai-sdk/mcp` transport, plus the `resource` and `iss` shims above.
- Q6. Cookie behavior at the callback: attributes, and whether a present session must match the attempt's Owner.
- Q7. Relayed servers: a Machine relay cannot start a login today.[^issue-1852] This is for the later map ticket and does not change client identity.

## Not found

- Any authorization server that caps users per client or rejects a shared client. Search covered the specification, four products, and Keycloak and Auth0 documentation.
- Any product that registers per Owner for a reason other than where it stores the information.

[^mcp-auth]: [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), "Authorization Response Validation".

[^mcp-registration]: [MCP client registration](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration), sections on priority, client ID metadata documents, dynamic registration and authorization server binding.

[^mcp-security]: [MCP authorization security considerations](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations), "Communication Security", "Open Redirection" and "Confused Deputy Problem".

[^sdk]: `@modelcontextprotocol/sdk` 1.32.0, `dist/esm/client/auth.d.ts` and `auth.js`, read from the installed package.

[^keycloak-max-clients]: [Keycloak client registration guide at 07fdad35f7ec0fbed18a3cb73401f38695de20f5](https://github.com/keycloak/keycloak/blob/07fdad35f7ec0fbed18a3cb73401f38695de20f5/docs/guides/securing-apps/client-registration.adoc#L218), "Max Clients Policy": rejects registration at or above the limit, "200 by default for anonymous registrations". `DEFAULT_MAX_CLIENTS = 200` in [`MaxClientsClientRegistrationPolicyFactory.java`](https://github.com/keycloak/keycloak/blob/07fdad35f7ec0fbed18a3cb73401f38695de20f5/services/src/main/java/org/keycloak/services/clientregistration/policy/impl/MaxClientsClientRegistrationPolicyFactory.java#L40). [Discussion 46037](https://github.com/keycloak/keycloak/discussions/46037) says 300, which disagrees with both and is not used here.

[^auth0-dcr]: [Auth0 Dynamic Client Registration](https://auth0.com/docs/get-started/applications/dynamic-client-registration). The 5 requests per second figure comes from a search summary of that page.

[^issue-1852]: [#1852](https://github.com/usestead/stead/issues/1852) library comparison comment, including its CIMD, `resource` and relay findings.

[^issue-1860]: [#1860](https://github.com/usestead/stead/issues/1860) resolution: explicit client first, discovery-driven registration next, installation callback by default.

[^lc-tokens]: [LibreChat token store keys](https://github.com/danny-avila/LibreChat/blob/5ced58ed657d322aa3809b69e16ab506de921392/packages/api/src/mcp/oauth/tokens.ts#L431-L435), `packages/api/src/mcp/oauth/tokens.ts` L431 to L435.

[^lc-handler]: [LibreChat redirect and client reuse check](https://github.com/danny-avila/LibreChat/blob/5ced58ed657d322aa3809b69e16ab506de921392/packages/api/src/mcp/oauth/handler.ts#L1076-L1090), `packages/api/src/mcp/oauth/handler.ts` L1076 to L1090.

[^ll-schema]: [LiteLLM per-user credentials table](https://github.com/BerriAI/litellm/blob/c68d3cf45f8adb44c96b1c8d4d4e8a5810270bf7/litellm/proxy/schema.prisma#L660-L669), `litellm/proxy/schema.prisma` L660 to L669.

[^ll-identity]: [LiteLLM mcp_oauth_token_identity](https://github.com/BerriAI/litellm/blob/c68d3cf45f8adb44c96b1c8d4d4e8a5810270bf7/litellm/proxy/mcp_server/db.py#L2274-L2308), `litellm/proxy/mcp_server/db.py` L2274 to L2308.

[^oc-requester]: [OpenClaw requester suffix](https://github.com/openclaw/openclaw/blob/09e07cd7d2548ee33740b31db5868cbf67038c7f/src/agents/mcp-oauth-identity.ts#L80-L93), `src/agents/mcp-oauth-identity.ts` L80 to L93.

[^oc-types]: [OpenClaw store row fields](https://github.com/openclaw/openclaw/blob/09e07cd7d2548ee33740b31db5868cbf67038c7f/src/agents/mcp-oauth-store.types.ts#L12-L21), `src/agents/mcp-oauth-store.types.ts` L12 to L21.

[^ow-main]: [Open WebUI client registration per connection](https://github.com/open-webui/open-webui/blob/f8e9e6cef585b4bb83029d717ac4bef47ddb2a28/backend/open_webui/main.py#L688-L701), `backend/open_webui/main.py` L688 to L701.

[^ow-oauth]: [Open WebUI shared redirect URI](https://github.com/open-webui/open-webui/blob/f8e9e6cef585b4bb83029d717ac4bef47ddb2a28/backend/open_webui/utils/oauth.py#L600-L607), `backend/open_webui/utils/oauth.py` L600 to L607.
