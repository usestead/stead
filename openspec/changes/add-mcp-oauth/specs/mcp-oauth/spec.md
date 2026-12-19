# Spec Delta

## Purpose

Remote MCP servers can require OAuth. Stead discovers the requirements of a server and uses one client for each installation and issuer. That client is a configured client, the client metadata document of the installation, or a registration. It runs the OAuth login and stores one grant for each holder, resource, and issuer. A token never leaves the hub.

## ADDED Requirements

### Requirement: A remote entry turns OAuth on with oauth

A remote MCP server entry MUST turn OAuth on with the field `oauth`. The value MUST be `true` or an object with an optional `scope` string and, for an operator entry only, an optional `authorizationServer` URL. A stdio entry MUST NOT set `oauth`.

#### Scenario: An operator entry turns OAuth on

- **WHEN** `mcpServers.docs` is a remote entry with `"oauth": true`
- **THEN** startup succeeds and the server uses a grant

#### Scenario: A stdio entry cannot set oauth

- **WHEN** `mcpServers.local` has a `command` and sets `oauth`
- **THEN** startup fails and names the `oauth` path of `local`

### Requirement: Headers of an OAuth entry follow one rule

An operator entry with `oauth` MUST NOT carry a header named `Authorization`, in any letter case. Such an operator entry MUST fail startup. A Workspace entry or an owner declaration with `oauth` MUST NOT carry any header. Stead MUST make such a Workspace entry unavailable and MUST refuse to save such an owner declaration.

#### Scenario: A static Authorization header conflicts

- **WHEN** `mcpServers.docs` sets `oauth` and a header named `authorization`
- **THEN** startup fails and names the `headers` path of `docs`

#### Scenario: A Workspace entry has a header

- **WHEN** a Workspace entry sets `oauth` and any header
- **THEN** that server is unavailable with a diagnostic that names the conflict

### Requirement: Every OAuth URL uses https

The URL of an OAuth server and each URL that Stead takes from its metadata MUST use `https`. This rule MUST apply to every source and to every host. It covers the configured `authorizationServer` and a `resource_metadata` hint. `mcpOAuth.privateHosts` exempts a host from the refusal set of address admission, not from this rule.

#### Scenario: An http server URL is refused

- **WHEN** a Workspace entry with `oauth` names `http://mcp.example/mcp`
- **THEN** the server is unavailable and Stead sends no request

#### Scenario: A listed host still needs https

- **WHEN** the operator lists `mcp.lan` and an operator entry with `oauth` names `http://mcp.lan/mcp`
- **THEN** the server is unavailable and Stead sends no request
- **AND** `https://mcp.lan/mcp` on the same listed host is admitted

#### Scenario: Metadata names an http endpoint

- **WHEN** the metadata of a server names an `http` token endpoint, also on a listed host
- **THEN** the login fails and Stead sends no request to that endpoint

### Requirement: Discovery fails closed

Stead MUST read the protected resource metadata of the server, unless the operator entry names its authorization server. The `resource` of that metadata MUST cover the server URL. Stead MUST use the first listed authorization server. Stead MUST NOT use the server origin as a fallback when the metadata is absent, refused, or invalid.

#### Scenario: No resource metadata

- **WHEN** the server publishes no protected resource metadata
- **THEN** the server is unavailable and Stead starts no registration or authorization

#### Scenario: The resource does not cover the server

- **WHEN** the metadata names a `resource` that does not cover the server URL
- **THEN** the login fails and Stead does not use the server URL as the resource

#### Scenario: The metadata request is refused

- **WHEN** admission refuses the request for the protected resource metadata
- **THEN** the server is unavailable and Stead does not try the server origin

### Requirement: A challenge hint uses address admission

A `resource_metadata` URL in a `WWW-Authenticate` challenge MUST use address admission, as each URL from metadata does. Stead MUST judge each redirect hop of that request again.

#### Scenario: A hint names a private address

- **WHEN** a 401 challenge names a `resource_metadata` URL on a private address that the operator did not list
- **THEN** the server is unavailable and Stead sends no request to that address

#### Scenario: A hint redirects to a refused address

- **WHEN** the request for the hint URL answers with a redirect to a loopback address
- **THEN** Stead sends no request to that address

### Requirement: An operator entry can name its authorization server

An operator entry with `oauth` can set `authorizationServer` to an issuer URL. Stead MUST then skip the protected resource metadata, use the server URL as the resource, and read the metadata of that issuer. Stead MUST apply every other rule of discovery. A Workspace entry or an owner declaration MUST NOT set it.

#### Scenario: A named authorization server replaces the resource metadata

- **WHEN** an operator entry sets `authorizationServer` and the server publishes no protected resource metadata
- **THEN** Stead reads the metadata of the named issuer and uses the server URL as the resource

#### Scenario: A named issuer is checked against its metadata

- **WHEN** the metadata fetched for the named issuer names another issuer
- **THEN** the login fails and no client registration or authorization URL is made

#### Scenario: A Workspace entry names an authorization server

- **WHEN** a Workspace entry sets `authorizationServer`
- **THEN** that server is unavailable with a diagnostic that names the field

#### Scenario: An owner declaration names an authorization server

- **WHEN** an owner declaration sets `authorizationServer`
- **THEN** Stead refuses to save it

### Requirement: Stead checks the authorization server metadata

The `issuer` in the metadata of the authorization server MUST equal, as an exact string, the authorization server that Stead used to fetch it. The metadata MUST list `S256` in `code_challenge_methods_supported`. Stead MUST refuse a server that breaks either rule.

#### Scenario: A metadata issuer that differs is refused

- **WHEN** the resource metadata names the issuer `https://auth.example/` and its metadata names the issuer `https://auth.example`
- **THEN** the login fails and no client registration or authorization URL is made

#### Scenario: A server without PKCE support is refused

- **WHEN** the metadata has no `code_challenge_methods_supported`
- **THEN** the login fails with guidance that the authorization server does not support `S256`

### Requirement: A grant key uses the canonical resource and the exact issuer

Stead MUST key a grant by the canonical form of the `resource` and by the exact `issuer` string. The canonical form of a resource has a lowercase scheme and host, no default port, no fragment, and no trailing slash unless the path is only `/`. Stead MUST NOT change the issuer string for the key. The grant and the OAuth login MUST also hold the exact resource string. Stead MUST send the exact strings on the wire and MUST compare `iss` and the metadata issuer as exact strings.

#### Scenario: Two resource spellings are one key

- **WHEN** the metadata names the resource `https://Example.com:443/mcp/` and an earlier login used `https://example.com/mcp` with the same issuer
- **THEN** both logins use one grant key
- **AND** each request carries the exact resource string of its own metadata

#### Scenario: Two issuer spellings are two keys

- **WHEN** an earlier login used the issuer `https://auth.example/tenant` and the metadata now names `https://auth.example/tenant/`
- **THEN** Stead looks up the grant for the new key and finds none
- **AND** the server is unavailable with the reason `auth`

#### Scenario: A changed issuer sends nothing

- **WHEN** the metadata of a server now names another issuer and a grant exists for the old issuer
- **THEN** Stead sends no access token and no refresh request to either issuer
- **AND** the server is unavailable with the reason `auth` and the grant stays

#### Scenario: Another issuer is another key

- **WHEN** the metadata of a server later names a different issuer
- **THEN** Stead looks up the grant for the new key and finds none
- **AND** the grant of the old key stays until its holder disconnects it

### Requirement: Every token request names the resource

Stead MUST send the `resource` parameter in the authorization request, in the code exchange, and in each refresh. The value MUST be the resource that discovery recorded: the `resource` of the protected resource metadata, or the configured server URL under `authorizationServer`.

#### Scenario: A refresh keeps the resource

- **WHEN** Stead refreshes a grant
- **THEN** the refresh request carries the same `resource` as the login

### Requirement: One client serves each installation and issuer

Stead MUST present one client for each installation and issuer. Stead MUST use the configured client of the issuer first. Else it MUST use the installation client metadata document, when that is on, the origin is public HTTPS, and the metadata sets both `client_id_metadata_document_supported` and `authorization_response_iss_parameter_supported` to `true`. Else it MUST register one by dynamic client registration. A code exchange that returns `invalid_client` MUST delete only the registration that the exchange used, identified by its row id and row version. A newer registration MUST stay.

#### Scenario: Two owners start at a new issuer

- **WHEN** two owners start a login against one new issuer at the same time
- **THEN** the issuer receives one registration request
- **AND** both logins present the same client id

#### Scenario: A configured client wins

- **WHEN** `mcpOAuth.clients` lists a client for the issuer and the issuer offers dynamic registration or CIMD
- **THEN** Stead sends no registration request and presents the configured client

#### Scenario: CIMD is used when advertised

- **WHEN** the origin is public HTTPS and the metadata sets `client_id_metadata_document_supported` and `authorization_response_iss_parameter_supported` to `true`
- **THEN** the client id is the URL of the installation client metadata document
- **AND** Stead sends no registration request and stores no registration

#### Scenario: CIMD without iss support uses DCR

- **WHEN** the origin is public HTTPS and the metadata sets `client_id_metadata_document_supported` but not `authorization_response_iss_parameter_supported`
- **THEN** Stead registers by dynamic client registration
- **AND** the login uses the redirect URI of the issuer segment

#### Scenario: A private origin falls back to DCR

- **WHEN** the metadata sets `client_id_metadata_document_supported` and the origin resolves to a private address
- **THEN** Stead registers by dynamic client registration

#### Scenario: The server does not advertise CIMD

- **WHEN** the metadata does not set `client_id_metadata_document_supported`
- **THEN** Stead registers by dynamic client registration

#### Scenario: No client is possible

- **WHEN** no client is configured and the issuer offers no CIMD support and no registration endpoint
- **THEN** the login fails with guidance to configure a client for that issuer
- **AND** no login loop starts

#### Scenario: The issuer rejects the stored client

- **WHEN** the code exchange of a login returns `invalid_client` for a registered client
- **THEN** Stead deletes the registration that the exchange used and fails that login with guidance to log in again

#### Scenario: A late rejection keeps a newer registration

- **WHEN** two logins used the registration C1, the first exchange got `invalid_client`, a new login registered C2, and the second exchange then gets `invalid_client`
- **THEN** Stead deletes no row and C2 stays with its secret

#### Scenario: A refresh rejection keeps the registration

- **WHEN** a refresh request returns `invalid_client`
- **THEN** only that grant gets the state `needs_login` and the shared registration stays

### Requirement: The installation origin is public HTTPS only when the hub judges it so

An origin MUST count as public HTTPS only when its scheme is `https`. Its host MUST also pass the fixed refusal set of address admission, as the hub resolves it. `mcpOAuth.privateHosts` MUST NOT make an origin public.

#### Scenario: A listed host does not make an origin public

- **WHEN** the first `WEB_ORIGIN` entry is `https://stead.lan` and the operator lists `stead.lan`
- **THEN** the origin is not public HTTPS and Stead uses no client metadata document

#### Scenario: An http origin is not public

- **WHEN** the first `WEB_ORIGIN` entry uses `http`
- **THEN** Stead uses no client metadata document

### Requirement: The installation serves one client metadata document

The web origin MUST serve one static client metadata document at `/oauth/mcp/client.json`. The API MUST build it from the first `WEB_ORIGIN` entry, never from a request header. Its `client_id` MUST be its own URL. Its `redirect_uris` MUST list only the callback URI with no issuer segment. Its `token_endpoint_auth_method` MUST be `none`. It MUST hold no secret and no owner data.

#### Scenario: The document ignores the request host

- **WHEN** a request for the document carries a `Host` header that is not the first `WEB_ORIGIN` entry
- **THEN** `client_id` and `redirect_uris` still use the first `WEB_ORIGIN` entry

#### Scenario: The client document content

- **WHEN** a client fetches `/oauth/mcp/client.json` on the first `WEB_ORIGIN` entry
- **THEN** `client_id` equals that URL and `redirect_uris` holds only the callback URI with no issuer segment
- **AND** `token_endpoint_auth_method` is `none`

### Requirement: The operator can turn the client metadata document off

The operator can set `mcpOAuth.clientMetadataDocument` to `false`. The default is `true`. When it is `false`, the web origin MUST serve no document, and Stead MUST NOT use a client metadata document as a client. Stead MUST then register by dynamic client registration.

#### Scenario: The switch is off

- **WHEN** `mcpOAuth.clientMetadataDocument` is `false` and the metadata sets `client_id_metadata_document_supported`
- **THEN** Stead registers by dynamic client registration and `/oauth/mcp/client.json` answers `404`

### Requirement: A stored registration follows the redirect URI

Stead MUST store the redirect URI with each registered client. When the current redirect URI differs, Stead MUST register a new client for new logins. A grant MUST keep the client that issued it and MUST refresh with it. A configured client with another registered redirect URI MUST fail with guidance for the operator.

#### Scenario: The web origin changes

- **WHEN** an installation changes its first `WEB_ORIGIN` entry after a registration
- **THEN** the next login registers a new client with the new redirect URI

#### Scenario: A grant of the old client keeps refreshing

- **WHEN** Stead replaced a registered public client and a grant holds the old client id
- **THEN** the refresh uses the old client id and no other grant or row changes

#### Scenario: A client with no stored secret needs a login

- **WHEN** a refresh needs the secret of a replaced client and Stead holds none
- **THEN** Stead sends no refresh and only that grant gets the state `needs_login`
- **AND** the holder of the grant writes that state, not the system context

#### Scenario: A new client source changes no grant

- **WHEN** the operator adds a configured client for an issuer or the issuer starts to advertise CIMD
- **THEN** new logins use the new client and existing grants keep their client

### Requirement: A grant and a registration record the client authentication method

Stead MUST record the `token_endpoint_auth_method` on each registration and each grant. Stead MUST send each refresh with the method that the grant records. A refresh that returns `invalid_client` MUST NOT delete a registration.

#### Scenario: A refresh uses the recorded method

- **WHEN** a grant records the method `client_secret_post`
- **THEN** the refresh request sends the client secret in the body

### Requirement: Token requests follow no redirect

Stead MUST NOT follow a redirect for a token, registration, or revocation request. Such a request MUST fail with a closed reason.

#### Scenario: A token endpoint redirect is refused

- **WHEN** a token endpoint answers a code exchange with HTTP 307 to another path
- **THEN** the login fails and Stead does not send the request body again

### Requirement: The redirect URI uses https

The redirect URI MUST use `https`. A loopback `WEB_ORIGIN` such as `http://localhost:3000` can use `http`.

#### Scenario: A loopback origin can use http

- **WHEN** the first `WEB_ORIGIN` entry is `http://localhost:3000`
- **THEN** the redirect URI of a registered client is `http://localhost:3000/oauth/mcp/callback/` followed by the issuer segment

#### Scenario: A non-loopback http origin cannot log in

- **WHEN** the first `WEB_ORIGIN` entry is `http://stead.lan`
- **THEN** a login fails with guidance to use `https`

### Requirement: The redirect URI is on the installation origin

The redirect URI MUST be the first `WEB_ORIGIN` entry followed by `/oauth/mcp/callback`, and the issuer segment for a registered or configured client. For an owner login, the web client MUST complete the login through the API with the `code`, `state`, and `iss` values and the path segment of the callback. The page MUST show the result. It MUST link back to the Chat when the login started from a Workspace entry. The page MUST NOT complete an installation login. It MUST show a completion value when the API finds no owner login.

#### Scenario: The callback page completes an owner login

- **WHEN** the browser reaches the callback page for an owner login with a valid `code` and `state`
- **THEN** the page sends them to the API and shows the result
- **AND** for a login from a Workspace entry, the page links back to that Chat

#### Scenario: The callback page shows a value for an installation login

- **WHEN** the browser reaches the callback page for an installation login
- **THEN** the page shows one completion value
- **AND** Stead stores no grant

### Requirement: The redirect URI names the issuer

A registered or configured client MUST use a redirect URI that is distinct for each issuer. Its last path segment MUST be the unpadded base64url form of the SHA-256 of the exact issuer string. A client metadata document client MUST use the callback URI with no segment, and only that client MUST use it. A registered or configured client MUST NOT use the callback URI with no segment. A registration MUST store its redirect URI. For a configured client, the configuration guidance and `mcp:status` MUST show the redirect URI that the operator registers. The completion MUST refuse a callback whose path differs from the redirect URI that the login recorded.

#### Scenario: Hostile metadata reuses the client of an honest server

- **WHEN** the metadata of an owner-declared server names issuer X, points its authorization endpoint at the honest server H, and its registration endpoint returns the client id that Stead registered at H
- **THEN** the authorization URL names the redirect URI with the segment of X
- **AND** that redirect URI differs from the one that the registration at H holds, so H can refuse the request

#### Scenario: A hostile registration returns the document URL

- **WHEN** the registration endpoint of hostile issuer X answers with the URL of the installation client metadata document as the client id, and the authorization endpoint of X is the honest server H
- **THEN** the authorization URL names that client id with the redirect URI of the segment of X
- **AND** the document lists only the callback URI with no segment, so H refuses the request

#### Scenario: A callback on the path of another issuer is refused

- **WHEN** a login for issuer X receives its callback on the redirect URI with the segment of issuer H
- **THEN** the completion fails and Stead sends no code to a token endpoint

#### Scenario: A configured client shows its redirect URI

- **WHEN** `mcpOAuth.clients` lists a client for an issuer and the operator runs `mcp:status`
- **THEN** the output shows the redirect URI with the segment of that issuer

### Requirement: The callback page keeps its input private

The callback page MUST load without a session and without a redirect to the sign-in page. It MUST send `Referrer-Policy: no-referrer`. It MUST remove `code`, `state`, and `iss` from the address bar on load. Stead MUST keep those values out of error reports, traces, and session replays.

#### Scenario: A signed-out visitor reaches the page

- **WHEN** a browser with no session loads the callback page with a `code` and a `state`
- **THEN** the page loads and no redirect to the sign-in page carries those values

#### Scenario: Error reports hold no callback value

- **WHEN** the callback page loads and an error report, a trace, or a replay is sent
- **THEN** no payload holds the `code`, the `state`, or the `iss`

### Requirement: The state names the kind of login

The `state` of an owner login MUST start with `o.`. The `state` of an installation login MUST start with `i.`. The callback page MUST send only an `o.` state to the API. The prefix MUST NOT decide which login the API finds.

#### Scenario: An installation state stays in the browser

- **WHEN** the callback page loads with a `state` that starts with `i.`
- **THEN** the page shows the completion value and sends nothing to the API

### Requirement: An owner login is stored before the URL is shown

Stead MUST store each owner OAuth login before it shows an authorization URL. The record MUST hold a hash of the `state`, the owner, the exact and canonical resource, and the exact issuer. It MUST also hold the redirect URI, the client id, the row id and row version of a stored registration, the encrypted PKCE verifier, and the expiry. The `state` MUST be random and MUST expire after 10 minutes.

#### Scenario: The state is stored as a hash

- **WHEN** an owner login starts
- **THEN** the stored record holds a hash of the `state` and no clear `state`

#### Scenario: An expired login fails

- **WHEN** the callback of an owner login arrives 11 minutes after the login started
- **THEN** the login fails and no grant is stored

### Requirement: An installation login has no stored row

An installation login MUST exist only in the `mcp:login` process that started it. That process MUST hold the `state`, the PKCE verifier, the definition digest, the row id and row version of a stored registration, and the expiry. Stead MUST NOT store a row for an installation login.

#### Scenario: An installation login stores no row

- **WHEN** the operator starts an installation login
- **THEN** the store holds no OAuth login row for it
- **AND** only the command that waits holds the `state` and the verifier

### Requirement: A Workspace login records its binding target

An OAuth login that starts for a Workspace entry MUST record the binding target of its Workspace root. The start request MUST take the Machine and the root from the Chat. A completion of that login MUST store the grant and the grant binding in one transaction. That transaction MUST also consume the login row, and it MUST fail and write nothing when the login row no longer exists. A login for another source MUST record no binding target.

#### Scenario: A Workspace login stores a binding

- **WHEN** an owner completes a login that started from a Workspace entry
- **THEN** the grant and a binding for that target and definition digest exist

#### Scenario: A disconnect during completion keeps the binding removed

- **WHEN** an owner starts a login for a bound Workspace entry and disconnects the binding while the completion waits or its code exchange is in progress
- **THEN** the completion fails, and it stores no grant and no binding
- **AND** a grant that existed before the login stays as it was
- **AND** the next request of that server carries no token, and the server is unavailable with the reason `auth`
- **WHEN** the owner disconnects the binding after the completion wrote the grant and the binding
- **THEN** the disconnect removes the binding

### Requirement: The definition digest stays on the server

The client MUST NOT supply a trusted definition digest. Stead MUST keep or compute it on the server. The digest MUST NOT enter model history, an entry result that the model sees, or a public share.

#### Scenario: The digest does not reach the model

- **WHEN** an entry card for a binding confirmation is shown
- **THEN** the digest is in a display-only part and not in model history or a public share

### Requirement: A login aborts when the server definition changed

The OAuth login MUST hold the definition digest at its start. The definition digest MUST be a keyed HMAC over the server id, the transport, the URL, and the `oauth` settings, as resolved. Logins and grant bindings MUST use one digest function. The completion MUST compare the digest with the current definition. It MUST fail and store no grant when they differ.

#### Scenario: The URL changes during a login

- **WHEN** the operator changes the URL of `docs` after `mcp:login docs` started and then pastes the completion value
- **THEN** the command fails with the reason `server_changed` and stores no grant

#### Scenario: A Workspace entry changes

- **WHEN** a Workspace file changes the URL of an entry between the start and the callback
- **THEN** the callback fails and stores no grant

### Requirement: The callback input is bounded

Stead MUST refuse a callback URL longer than 8 KiB and a callback with more than one `iss`. The callback page MUST send `Cache-Control: no-store` and a Content-Security-Policy that allows no script from another origin. Stead MUST compare a `state` in constant time. Stead MUST refuse an authorization URL that is longer than 8 KiB or holds a control character.

#### Scenario: An oversized callback is refused

- **WHEN** a callback URL is longer than 8 KiB
- **THEN** Stead refuses it and consumes no login

#### Scenario: A repeated iss is refused

- **WHEN** a callback holds two `iss` parameters
- **THEN** the completion fails and stores no grant

#### Scenario: The callback page is not cached

- **WHEN** the browser loads the callback page
- **THEN** the response has `Cache-Control: no-store` and a Content-Security-Policy

#### Scenario: An authorization URL with a control character is refused

- **WHEN** the configured scope of a server holds a line break
- **THEN** the login fails and Stead shows no URL

### Requirement: A new login replaces a grant only after it succeeds

A login for an existing grant key MUST keep the stored grant until the new grant is saved. A failed or expired login MUST leave the stored grant as it was. The new grant MUST replace it under the row-version rule.

#### Scenario: A failed login keeps the grant

- **WHEN** the code exchange of a second login for the same key fails
- **THEN** the grant of the first login stays usable

### Requirement: A login completes once

Stead MUST find an owner login by the hash of the `state`. Before it sends the code, Stead MUST claim the login in one statement, and only one completion can claim it. Stead MUST consume the claimed login in the transaction that writes the grant. That transaction MUST fail and write nothing when the login row no longer exists. A completion that fails after its claim MUST delete its login row. The `mcp:login` command MUST accept one completion value and then end. A second completion with the same `state` MUST fail and MUST send no code. An unknown `state` MUST fail and MUST change no row.

#### Scenario: A replayed completion fails

- **WHEN** a completion with a valid `state` succeeds and the same completion arrives again
- **THEN** the second completion fails and the grant stays as the first completion wrote it

#### Scenario: A completion during another exchange sends no code

- **WHEN** a completion claimed a login and its code exchange is in progress, and a second completion with the same `state` arrives
- **THEN** the second completion fails and sends no code to a token endpoint

### Requirement: The completion checks the issuer

The completion MUST compare a present `iss` with the recorded issuer as exact strings before it sends the code. It MUST refuse an absent `iss` when the metadata sets `authorization_response_iss_parameter_supported`. It MUST send the recorded `resource`, redirect URI, and verifier.

#### Scenario: A different issuer is refused

- **WHEN** the completion carries an `iss` that differs from the recorded issuer
- **THEN** Stead sends no code to a token endpoint and stores no grant

#### Scenario: A required iss is missing

- **WHEN** the metadata sets `authorization_response_iss_parameter_supported` and the completion has no `iss`
- **THEN** the login fails and stores no grant

### Requirement: An owner login completes under the session of the owner

An owner login row MUST be visible only under the identity of its owner. The API MUST complete an owner login under the identity of the authenticated session. Stead MUST NOT take the owner from `state` or from another request field. A request without that session MUST fail.

#### Scenario: Another user completes an owner login

- **WHEN** owner B sends the callback of a login that owner A started
- **THEN** the completion fails and finds no login
- **AND** the login of owner A stays valid until it expires, and neither owner has a new grant

#### Scenario: No session on an owner login

- **WHEN** a completion for an owner login carries no session
- **THEN** the completion fails and stores no grant

#### Scenario: One owner cannot read another login

- **WHEN** owner B reads the OAuth login table
- **THEN** B sees no login of owner A

### Requirement: The authorization URL names the server, the resource, and the issuer

Stead MUST show the server name, the origin of the resource, and the issuer host with each authorization URL. The resource origin is the host that receives the token. Stead MUST flag the URL when the two hosts differ and neither is a subdomain of the other. Stead MUST show the URL only to the owner who requested it or to the operator command.

#### Scenario: The owner sees the origins

- **WHEN** an owner selects Connect for the server `docs`
- **THEN** the response names `docs`, the origin of the resource, and the issuer host with the URL

#### Scenario: The hosts differ

- **WHEN** the resource host is `mcp.example` and the issuer host is `login.other.example`
- **THEN** the response flags that the hosts differ

#### Scenario: The entry result holds no URL

- **WHEN** a Workspace entry reports a server that needs login
- **THEN** the result names the server and the reason `auth`
- **AND** the result holds no authorization URL

### Requirement: A login shows the scope that it requests

Before Stead shows an authorization URL, it MUST show the scope that the URL requests. When the last `insufficient_scope` challenge of the server added scope tokens to that scope, Stead MUST name the tokens that only that challenge added. This MUST apply to `mcp:login` and to the response of an owner Connect. A login that requests no scope MUST show no scope line.

#### Scenario: A login names the scope that a challenge added

- **WHEN** the configured scope of `docs` is `read`, the last challenge of `docs` named `write`, and the operator runs `mcp:login docs`
- **THEN** the output shows the requested scope `read write` before the URL
- **AND** it names `write` as the scope that the last challenge of the server added

#### Scenario: Connect shows the requested scope

- **WHEN** an owner selects Connect for a server whose login requests a scope
- **THEN** the response shows that scope with the URL and names any tokens that only the last challenge added

### Requirement: The operator logs in from the installation command

The operator MUST log in with `mcp:login <server>` on a host of the installation. The command MUST name an operator entry that has `oauth` on. It MUST start no HTTP server and no queue consumer. It MUST show the URL and wait until the operator pastes the completion value. The command MUST perform the token exchange.

#### Scenario: Login for an unknown server fails

- **WHEN** the operator runs `mcp:login docs` and no entry named `docs` has `oauth` on
- **THEN** the command fails and the store does not change

#### Scenario: The command starts no server

- **WHEN** the operator runs `mcp:login docs`
- **THEN** the process opens no HTTP port and claims no queue job

#### Scenario: The operator completes the login

- **WHEN** the operator pastes the completion value of the page into the command that waits
- **THEN** the command exchanges the code and stores the installation grant

### Requirement: An installation login needs a completion value

The callback page MUST show one completion value for an installation login. The value MUST hold the `code`, the `state`, the `iss`, and the path segment of the callback. The command that waits MUST refuse a value whose `state` differs from its own or whose login has expired. A leaked authorization URL alone MUST NOT store a grant. Stead MUST NOT log the value.

#### Scenario: A leaked URL completed by someone else stores nothing

- **WHEN** another person opens the leaked authorization URL and authorizes
- **THEN** the callback page shows a completion value and sends nothing to the API
- **AND** the store holds no new grant until the waiting command receives a value

#### Scenario: A wrong value is refused

- **WHEN** the operator pastes a value whose `state` differs from the login
- **THEN** the command refuses it and stores no grant

#### Scenario: An expired value is refused

- **WHEN** the operator pastes a valid value 11 minutes after the login started
- **THEN** the command refuses it and stores no grant

#### Scenario: The value is not logged

- **WHEN** the operator pastes a completion value
- **THEN** no log line or error holds the value

### Requirement: The operator reads grant state with mcp:status

The command `mcp:status` MUST list each operator entry that has `oauth` on with the state `active`, `needs login`, or `not stored`, as `credential:status` names them. It MUST discover the grant key of each entry. It MUST show the issuer and the expiry time. It MUST show no token, client secret, or `state`. It MUST show `key missing` for a grant whose key the operator removed, and it MUST start without that key.

#### Scenario: Status shows states only

- **WHEN** the operator runs `mcp:status` with one grant and one entry that has no grant
- **THEN** the output shows `active` for the first and `not stored` for the second
- **AND** the output holds no token

#### Scenario: A removed key

- **WHEN** a stored grant has the key id of a key that the operator removed
- **THEN** `mcp:status` starts and shows `key missing` for that grant

### Requirement: mcp:disconnect handles a lost key

`mcp:disconnect` MUST delete a grant whose key the operator removed. It MUST report that revocation was not attempted.

#### Scenario: MCP disconnect after a lost key

- **WHEN** the operator runs `mcp:disconnect docs` for a grant whose key was removed
- **THEN** the command deletes the grant and reports that revocation was not attempted

### Requirement: The operator log names the login command

When an operator server enters the state `auth`, Stead MUST write one log line that names the server and the command `mcp:login <server>`. Stead MUST write it again only at the next state change. The line MUST NOT hold a URL or a token.

#### Scenario: A server needs a login

- **WHEN** an operator server with `oauth` on has no grant at startup
- **THEN** the log has one line that names the server and `mcp:login docs`

#### Scenario: No repeat per turn

- **WHEN** ten turns start while that server stays in the state `auth`
- **THEN** Stead writes no further line for it

### Requirement: An operator server uses the installation grant

An MCP server in operator configuration MUST use the installation grant of its resource and issuer. It MUST NOT use an owner grant. A server with no installation grant MUST NOT block startup.

#### Scenario: Owners share the operator grant

- **WHEN** two owners run tools of an operator server that has an installation grant
- **THEN** both calls carry the access token of that grant

#### Scenario: An owner grant is not used

- **WHEN** an owner holds a grant for the resource and issuer of an operator server
- **THEN** the operator server still uses the installation grant

#### Scenario: A server with no login does not block startup

- **WHEN** the operator configures `oauth` on a server and has not logged in
- **THEN** startup succeeds and the server is unavailable with the reason `auth`

### Requirement: An owner server uses the owner grant

A server that a Workspace or an owner declares MUST use the grant of the owner who calls. The grant key MUST be the owner, the resource, and the issuer. Every declaration of that resource and issuer MUST share the grant. A Run MUST NOT use the grant of another owner or the installation grant.

#### Scenario: Two declarations share a grant

- **WHEN** an owner declares a server and a Workspace names the same resource and issuer
- **AND** the owner confirms the binding of the Workspace entry
- **THEN** one login serves both declarations

#### Scenario: A missing owner grant does not fall back

- **WHEN** the owner has no grant for a Workspace server and the installation has a grant for the same resource and issuer
- **THEN** the server is unavailable with the reason `auth`
- **AND** no request carries the installation token

### Requirement: Owner grants serve only Runs of an owner origin

Stead MUST use an owner grant and start an owner-declared server only in a Run whose origin is `owner` or `agent`. This includes a job-notice Run that takes such an origin. A Run origin that a later change adds MUST NOT use an owner grant until a change allows it.

#### Scenario: A job-notice Run inherits the origin

- **WHEN** a job-notice Run takes the origin `owner`
- **THEN** it can use the owner grants of that owner

### Requirement: Owner grants are used only inside a Run attempt

A server that uses an owner grant MUST NOT reconnect, discover again, or refresh outside a Run attempt. Outside an attempt its fetch wrapper MUST refuse every request except a close of the transport, and it MUST attach no token. The owner's disconnect is the exception: its revocation request can run outside a Run.

#### Scenario: An idle owner set sends no refresh

- **WHEN** a client set with an owner grant is idle and its access token expires
- **THEN** Stead sends no refresh request and no reconnect for it until the next attempt starts

#### Scenario: The SSE re-GET outside a Run sends no token

- **WHEN** the transport of an owner-grant server opens its SSE stream again while no attempt is active
- **THEN** Stead refuses that request and sends no token and no refresh

### Requirement: A server records its grant key

Stead MUST record the exact and canonical resource and the exact issuer of each OAuth server at each discovery and each login. For a failure in the state `auth`, it MUST also record the row id and the `grant_generation` of the grant, or that none exists. The recorded row id and `grant_generation` MUST come from the same grant snapshot that the failed request used. Stead MUST NOT record a value from an earlier read, and it MUST NOT record the value of the row at the time it writes the record. After a 401 recovery, the failed request is the request that Stead sent again. For a Workspace entry, it MUST also record the row id of the binding that applied, or that none applied. Recovery and the owner list MUST use this record.

#### Scenario: A grant appears

- **WHEN** a server is in the state `auth` with no grant and a login then creates one
- **THEN** the next attempt finds a grant for the recorded key and reconnects the server

#### Scenario: A grant is replaced

- **WHEN** a server is in the state `auth` and a new login changes the `grant_generation` of its grant
- **THEN** the next attempt reconnects the server

#### Scenario: A login during the failed request is a change

- **WHEN** a request reads the grant, a login then stores a new grant, and the request fails and the server becomes `auth`
- **THEN** the record holds the generation that the request read
- **AND** the next attempt start reconnects the server

#### Scenario: The grant that the failed request used is no change

- **WHEN** a login stores a new grant before a request reads the grant, the request uses that new grant, and the request fails and the server becomes `auth`
- **THEN** the record holds the generation of the new grant
- **AND** the next attempt start does not reconnect the server

### Requirement: A grant change is found from the record

A server in the state `auth` MUST count as changed when a login or a binding confirmation wrote after the failed request read the grant. A login for the recorded resource under another issuer MUST also count. A refresh MUST NOT count. Stead MUST NOT count a write that it recorded with the failure.

#### Scenario: A confirmation reconnects the server

- **WHEN** a Workspace server is in the state `auth` for a missing binding and the owner confirms the binding
- **THEN** the next attempt reconnects the server

#### Scenario: A login under a new issuer applies

- **WHEN** a server is in the state `auth` for issuer A and the operator logs in after discovery names issuer B
- **THEN** the next attempt discovers again and connects with the grant of issuer B

#### Scenario: A refresh by another server is no change

- **WHEN** a server is in the state `auth` and another server that shares its grant refreshes the grant
- **THEN** the next attempt does not reconnect the server

#### Scenario: Its own needs_login write is no change

- **WHEN** a 401 gives a grant the state `needs_login` and the server becomes `auth`
- **THEN** the next attempt does not reconnect the server

### Requirement: Each request reads the grant

Each request to an OAuth server MUST read the grant from the store. A new login MUST apply to the next request. Stead MUST NOT keep a token for a Run, a client, or a process.

#### Scenario: A login applies to the next request

- **WHEN** the operator logs in again between two requests of one Run
- **THEN** the second request carries the new token

### Requirement: Stead refreshes a grant under the refresh rules

Stead MUST refresh a grant by the rules of `credential-refresh`. One process exchanges a token at a time. Stead records the exchange start first and never sends a possibly sent token again. Stead MUST NOT let an MCP client library refresh a token. A refresh MUST use the token endpoint and the client id that the grant records.

#### Scenario: Two processes need a refresh together

- **WHEN** an API process and a worker process both need a grant that expires within 5 minutes
- **THEN** the token endpoint receives one refresh request

#### Scenario: A refresh with no answer needs a login

- **WHEN** Stead sent a refresh request and the token endpoint did not answer before the exchange timeout
- **THEN** Stead does not send that refresh token again
- **AND** the grant gets the state `needs_login`

#### Scenario: An unknown outcome needs a login

- **WHEN** a refresh request is sent and the token endpoint answers with HTTP 503
- **THEN** Stead does not send that refresh token again
- **AND** the grant gets the state `needs_login`

### Requirement: A 403 insufficient_scope asks for a new login

A `403` response with `insufficient_scope` MUST NOT start a refresh. Stead MUST record the scope of the challenge with the grant and make that server unavailable with the reason `auth`. The next login for that key MUST request that scope. The stored grant MUST stay until a new grant replaces it.

#### Scenario: A scope challenge starts no refresh

- **WHEN** a request gets `403` with `insufficient_scope` and the scope `write`
- **THEN** Stead sends no refresh request and the server is unavailable with the reason `auth`

#### Scenario: The next login asks for the scope

- **WHEN** the operator runs `mcp:login docs` after that challenge
- **THEN** the authorization request holds the scope `write`
- **AND** the stored grant stays until the login completes

### Requirement: A challenge scope is validated

Stead MUST store a challenge scope only when it follows the scope syntax of RFC 6749 section 3.3 and has at most 1,024 characters. Stead MUST ignore any other challenge scope.

#### Scenario: An invalid scope is ignored

- **WHEN** a `403` challenge names the scope `read "write"`
- **THEN** Stead stores no scope and the server is unavailable with the reason `auth`

### Requirement: A token goes only to the resource origin

Stead MUST attach the access token only to a request to the origin of the recorded resource. Stead MUST NOT attach it to a metadata, registration, token, or revocation request. Stead MUST NOT attach it to a request after a cross-origin redirect.

#### Scenario: A redirect carries no token

- **WHEN** a server answers a request with a redirect to another origin
- **THEN** no request to that origin holds an `Authorization` header

### Requirement: A 401 gets one recovery

A 401 to a request that is not a tool call MUST get one recovery. Stead MUST read the grant again. When the stored token differs from the rejected token, Stead MUST send the request again with the stored token. Else Stead MUST refresh once and send the request again. A 401 to a tool call MUST get no recovery.

#### Scenario: A recovery after one rejection

- **WHEN** an initialize request gets HTTP 401 and a peer stored a newer token
- **THEN** Stead sends the request again once with the stored token and sends no refresh request

#### Scenario: A refresh after one rejection

- **WHEN** an initialize request gets HTTP 401 and the store still holds the rejected token
- **THEN** Stead refreshes the grant once and sends the request again with the new token

#### Scenario: A tool call is not sent again

- **WHEN** a tool call gets HTTP 401
- **THEN** the call fails and Stead does not send it again

### Requirement: Lost access makes only that server unavailable

A permanent refresh failure MUST give the grant the state `needs_login`. A 401 to the request after a recovery MUST also give that grant version the state `needs_login`. That write MUST be conditional on the version that the request carried. The server MUST then be unavailable with the reason `auth`. Other servers MUST stay available. Stead MUST NOT refresh or reconnect that server until its grant changes.

#### Scenario: A permanent refresh failure

- **WHEN** the token endpoint answers a refresh request with `invalid_grant`
- **THEN** the grant gets the state `needs_login` and the server is unavailable with the reason `auth`
- **AND** other MCP servers of the Run stay available

#### Scenario: A 401 after a refresh needs a login

- **WHEN** an initialize request gets HTTP 401 again with the token that its refresh just stored
- **THEN** the grant gets the state `needs_login` and the server is unavailable with the reason `auth`
- **AND** Stead sends no further refresh and no reconnect for it until the grant changes

#### Scenario: A newer grant is not marked

- **WHEN** a request after a recovery gets HTTP 401 and a login stored a newer grant version in the meantime
- **THEN** the newer version keeps the state `active`

### Requirement: Disconnect deletes the grant

Disconnect MUST delete the grant row under the row-version rule. It MUST ask the authorization server to revoke the refresh token when the metadata lists a revocation endpoint. The revocation result MUST NOT change the local result. A refresh in progress MUST NOT restore the row. Stead MUST send a token that such a refresh returns for revocation, best effort, and MUST NOT store it.

#### Scenario: Revocation fails

- **WHEN** the revocation endpoint answers with an error during disconnect
- **THEN** the grant row is deleted and the result reports the revocation failure apart from the local result

#### Scenario: Disconnect of a grant during a refresh

- **WHEN** a refresh is in progress and the owner disconnects the grant
- **THEN** the refresh result does not create a row
- **AND** Stead asks for revocation of the returned token, best effort
- **AND** the next request fails as `auth`

### Requirement: Admission refuses a fixed set of addresses

Address admission MUST refuse the special-purpose and reserved ranges that `design.md` lists, and each IPv4-mapped, IPv4-compatible, NAT64, and 6to4 form of a refused address. It MUST refuse the named cloud metadata addresses and host names. Stead MUST NOT follow a redirect to an address that it did not judge.

#### Scenario: A mapped loopback is refused

- **WHEN** a host resolves to `::ffff:127.0.0.1`
- **THEN** admission refuses it

#### Scenario: A NAT64 address embeds a private address

- **WHEN** a host resolves to `64:ff9b::a00:1`, which embeds `10.0.0.1`
- **THEN** admission refuses it
- **AND** `64:ff9b::808:808`, which embeds a public address, is admitted

#### Scenario: A 6to4 address embeds loopback

- **WHEN** a host resolves to `2002:7f00:1::1`, which embeds `127.0.0.1`
- **THEN** admission refuses it

#### Scenario: Reserved ranges are refused

- **WHEN** a host resolves to `198.18.0.1`, `240.0.0.1`, or `2001::1`
- **THEN** admission refuses each address

#### Scenario: A cloud metadata address is refused

- **WHEN** a host resolves to `168.63.129.16` or the host name is `metadata.google.internal`
- **THEN** admission refuses it

#### Scenario: A redirect is judged

- **WHEN** a response redirects to a private address that the operator did not list
- **THEN** Stead sends no request to that address

### Requirement: Admission depends on the source of the URL

Each discovery, registration, token, and revocation request MUST use address admission, and each connection to an OAuth server MUST use it. A Workspace or owner source, and each URL that its metadata names, MUST get the fixed set. Each URL that the metadata of an operator server names MUST also get it. The exception is the host of the configured server or of its `authorizationServer`. Metadata and unspecified addresses MUST be refused for every source.

#### Scenario: A Workspace names a loopback server

- **WHEN** a Workspace entry with `oauth` names `https://127.0.0.1:8080/mcp` and the operator lists no such host
- **THEN** the server is unavailable and Stead sends no request to that address

#### Scenario: Metadata names an internal token endpoint

- **WHEN** the metadata of a Workspace server names a token endpoint on a private address that the operator did not list
- **THEN** the login fails and Stead sends no request to that address

#### Scenario: A private authorization server that the operator named

- **WHEN** an operator entry sets `authorizationServer` to `https://keycloak.lan/realms/x` and its metadata names a token endpoint on `keycloak.lan`
- **THEN** Stead uses that endpoint, although `keycloak.lan` is private

#### Scenario: An operator server on a private network

- **WHEN** an operator server with `oauth` has a private address
- **THEN** Stead connects to it, as for an operator server without `oauth`

#### Scenario: An operator server names another private host

- **WHEN** the metadata of an operator server names a token endpoint on another private host that the operator did not list
- **THEN** the login fails and Stead sends no request to that host

#### Scenario: A metadata address is refused for an operator server

- **WHEN** an operator entry names `https://169.254.169.254/mcp`
- **THEN** the server is unavailable and Stead sends no request to that address

### Requirement: The operator can list hosts that admission accepts

The operator can list exempt hosts in `mcpOAuth.privateHosts`. Each entry MUST be an exact host name or IP literal, with an optional port. Stead MUST NOT accept a range. Stead MUST pin each connection to the addresses that it resolved for that request. A Workspace file, an owner declaration, and server metadata MUST NOT change the list.

#### Scenario: A listed private host works

- **WHEN** the operator lists `10.0.0.5:8443` and a Workspace entry names `https://10.0.0.5:8443/mcp`
- **THEN** Stead connects to that host

#### Scenario: An unlisted private host is refused

- **WHEN** the operator lists `10.0.0.5` and a Workspace entry names `https://10.0.0.6/mcp`
- **THEN** the server is unavailable and Stead sends no request to `10.0.0.6`

#### Scenario: A Workspace file cannot extend the list

- **WHEN** a Workspace file names `privateHosts` or a server of the Workspace advertises a private host in its metadata
- **THEN** Stead refuses that host and the list does not change

#### Scenario: A metadata address stays refused

- **WHEN** the operator lists `169.254.169.254`
- **THEN** Stead still refuses each request to that address

### Requirement: A token never reaches a Machine

Stead MUST NOT send an access token, a refresh token, a client secret, or an authorization URL to a Machine daemon. A Workspace entry with `oauth` MUST NOT use the Machine relay.

#### Scenario: A Machine sees no token

- **WHEN** a Run uses a Workspace OAuth server on a Machine
- **THEN** no message to that Machine holds a token, a client secret, or an authorization URL

#### Scenario: A server that only the Machine can reach

- **WHEN** a Workspace OAuth entry names a host that only the Machine network reaches
- **THEN** the server is unavailable and the hub does not use the Machine relay

### Requirement: A library error becomes a closed reason

Stead MUST map each error of the OAuth libraries to a closed reason. The error message MUST NOT reach a log, a Run event, a persisted error, or an output. Some library messages hold the raw response body.

#### Scenario: A raw body is not passed on

- **WHEN** a registration or code exchange gets a response that is not an OAuth error and holds a token
- **THEN** the login fails with a closed reason and no text of the response

### Requirement: Grant secrets never escape

Stead MUST add each token, client secret, `code`, `state`, completion value, PKCE verifier, and session id to the protected values. It MUST do so before it sends or stores the value. These values MUST NOT appear in model context, owner output, logs, or persisted errors. A failure MUST carry a closed reason and no response body.

#### Scenario: A server echoes the access token

- **WHEN** an MCP result echoes the access token of the grant
- **THEN** the tool observation holds the redaction marker and not the token

#### Scenario: A token endpoint error is not logged

- **WHEN** a token endpoint answers with a body that holds a token
- **THEN** no log line, Run event, or stored error holds the body

### Requirement: A Workspace server needs a binding to use an owner grant

A Workspace entry with `oauth` MUST NOT use an owner grant until a grant binding of that owner applies to it. Stead MUST check the binding on each request. A binding is the owner's approval of that server for that Workspace. Until then the server MUST be unavailable with the reason `auth`. A login that the owner starts for that entry MUST store the grant and the binding together.

#### Scenario: A cloned repository names a granted server

- **WHEN** a Workspace entry names a resource and issuer for which the owner has a grant and no binding applies
- **THEN** the server is unavailable with the reason `auth`
- **AND** no request carries the token of the grant

#### Scenario: The owner confirms

- **WHEN** the owner confirms the use of the grant from the Workspace entry result
- **THEN** the next client start connects with the grant

### Requirement: A confirmation reads the entry again

A confirmation MUST take the Machine and the root from the Chat. It MUST read the entry again from the Machine. That digest MUST equal the digest that the owner saw. The card MUST show the server name, the resource origin, and the issuer host. Stead MUST refuse a binding for an entry whose id shadows an operator server id.

#### Scenario: The entry changed after the card was shown

- **WHEN** the owner confirms, and the Workspace file changed after the entry card showed its digest
- **THEN** Stead refuses the confirmation and stores no binding

#### Scenario: The card names the origins

- **WHEN** an entry card asks the owner to confirm a binding
- **THEN** it shows the server name, the resource origin, and the issuer host

#### Scenario: A shadowing entry cannot be bound

- **WHEN** a Workspace entry with `oauth` has the id of an operator server and the owner confirms it
- **THEN** Stead refuses the confirmation and stores no binding

### Requirement: A grant binding names the Workspace root

A binding MUST name the owner, the Machine, the Workspace root path, the resource, and the issuer. It MUST hold the definition digest of the entry. A binding MUST NOT apply when the Machine, the root path, or the digest differs. Each binding MUST be unique for its owner, Machine, root path, resource, issuer, and digest. Stead MUST NOT use repository or checkout records for a binding. Disconnect of a binding MUST remove that approval. In the same transaction, the disconnect MUST first delete each login row of that owner that has the same binding target, resource, issuer, and definition digest, claimed or not, and then delete the binding. A completion and a disconnect MUST serialize on the login row.

#### Scenario: A changed entry needs a new confirmation

- **WHEN** the URL or the `oauth` settings of a bound entry change
- **THEN** the server is unavailable with the reason `auth` until the owner confirms again

#### Scenario: Another root needs its own confirmation

- **WHEN** a binding exists for one root and the same entry appears at another root path
- **THEN** the server at the other root is unavailable with the reason `auth` until the owner confirms that root

#### Scenario: The same root with the same entry keeps the binding

- **WHEN** a different repository is placed at a bound root path and declares an identical entry
- **THEN** the binding applies and the server connects with the grant

#### Scenario: A disconnected binding needs a new confirmation

- **WHEN** the owner disconnects a binding through the API
- **THEN** the next request of the server of that root carries no token, and the server is unavailable with the reason `auth`

#### Scenario: A server without oauth needs no binding

- **WHEN** a Workspace entry has no `oauth`
- **THEN** Stead starts it as before, with no binding or approval

### Requirement: Grant bindings are visible only to their owner

The grant binding table MUST have enabled and forced row-level security with an owner policy. A transaction with no identity MUST see no binding. One owner MUST NOT read, write, or delete a binding of another owner.

#### Scenario: Another owner cannot confirm

- **WHEN** owner B confirms a binding for a root that owner A uses
- **THEN** no binding exists for owner A

#### Scenario: Another owner reads a binding

- **WHEN** owner B lists bindings and owner A has a binding
- **THEN** the list of owner B holds no binding of owner A

#### Scenario: No identity sees no binding

- **WHEN** a transaction with no identity reads the binding table
- **THEN** it sees no row

### Requirement: Operators have no read path to owner grants

Only the owner of a grant MUST list, check, or disconnect it. `mcp:status` and `credential:status` MUST show no owner grant, owner login, or owner binding. An operator command or endpoint MUST NOT read the content of an owner grant. There are two exceptions. `credential:rotate-keys` decrypts and re-encrypts owner rows and shows nothing. `credential:rotate-keys --purge-missing` deletes the rows of a removed key, decrypts nothing, and shows counts only.

#### Scenario: Operator status shows no owner row

- **WHEN** an owner holds a grant and the operator runs `mcp:status` and `credential:status`
- **THEN** neither output names that grant, its owner, or its server

#### Scenario: An owner sees only own grants

- **WHEN** owner B lists grants and states through the API
- **THEN** the list holds no row of owner A
