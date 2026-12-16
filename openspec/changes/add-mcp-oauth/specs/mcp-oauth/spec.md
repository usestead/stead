# Spec Delta

## Purpose

Remote MCP servers can require OAuth. Stead discovers the requirements of a server and registers one client for each issuer. It runs the login and stores one grant for each holder, resource, and issuer. A token never leaves the hub.

## ADDED Requirements

### Requirement: A remote entry turns OAuth on with oauth

A remote MCP server entry MUST turn OAuth on with the field `oauth`. The value MUST be `true` or an object with an optional `scope` string. An entry with `oauth` MUST NOT set a header named `Authorization`. A stdio entry MUST NOT set `oauth`.

#### Scenario: An operator entry turns OAuth on

- **WHEN** `mcpServers.docs` is a remote entry with `"oauth": true`
- **THEN** startup succeeds and the server uses a grant

#### Scenario: A static Authorization header conflicts

- **WHEN** `mcpServers.docs` sets `oauth` and a header named `authorization`
- **THEN** startup fails and names the `headers` path of `docs`

#### Scenario: A stdio entry cannot set oauth

- **WHEN** `mcpServers.local` has a `command` and sets `oauth`
- **THEN** startup fails and names the `oauth` path of `local`

### Requirement: Stead discovers the authorization requirements of a server

Stead MUST read the protected resource metadata of the server and the metadata of its authorization server. The `issuer` in the metadata MUST equal the issuer that Stead used to fetch it. Stead MUST refuse an authorization server whose `code_challenge_methods_supported` is absent or does not list `S256`.

#### Scenario: A metadata issuer that differs is refused

- **WHEN** the metadata fetched for issuer `https://auth.example` names the issuer `https://other.example`
- **THEN** the login fails and no client registration or authorization URL is made

#### Scenario: A server without PKCE support is refused

- **WHEN** the metadata has no `code_challenge_methods_supported`
- **THEN** the login fails with guidance that the authorization server does not support `S256`

#### Scenario: A server without resource metadata uses its origin

- **WHEN** the server publishes no protected resource metadata
- **THEN** Stead uses the origin of the server as the authorization server

### Requirement: Every token request names the resource

Stead MUST send the `resource` parameter in the authorization request, in the code exchange, and in each refresh. The value MUST be the `resource` of the resource metadata when it covers the server URL. Otherwise the value MUST be the canonical server URL.

#### Scenario: A server without resource metadata still gets a resource

- **WHEN** a login runs against a server that publishes no resource metadata
- **THEN** the authorization request and the code exchange carry the canonical server URL as `resource`

#### Scenario: A refresh keeps the resource

- **WHEN** Stead refreshes a grant
- **THEN** the refresh request carries the same `resource` as the login

### Requirement: One client serves each installation and issuer

Stead MUST hold one client for each installation and issuer. The operator flow and each owner flow MUST present that client. Stead MUST use the configured client of the issuer first. If none exists, Stead MUST register one by dynamic client registration.

#### Scenario: Two owners start at a new issuer

- **WHEN** two owners start a login against one new issuer at the same time
- **THEN** the issuer receives one registration request
- **AND** both logins present the same client id

#### Scenario: A configured client wins

- **WHEN** `mcpOAuth.clients` lists a client for the issuer and the issuer offers dynamic registration
- **THEN** Stead sends no registration request and presents the configured client

#### Scenario: No client is possible

- **WHEN** no client is configured and the issuer offers no registration endpoint
- **THEN** the login fails with guidance to configure a client for that issuer
- **AND** no login loop starts

### Requirement: A stored registration follows the redirect URI

Stead MUST store the redirect URI with each registered client. When the current redirect URI differs, Stead MUST register a new client. A configured client with another registered redirect URI MUST fail with guidance for the operator.

#### Scenario: The web origin changes

- **WHEN** an installation changes its first `WEB_ORIGIN` entry after a registration
- **THEN** the next login registers a new client with the new redirect URI

### Requirement: The redirect URI is on the installation origin

The redirect URI MUST be the first `WEB_ORIGIN` entry followed by `/oauth/mcp/callback`. The web client MUST complete the login through the API with the `code`, `state`, and `iss` values of the callback.

#### Scenario: The callback page completes the login

- **WHEN** the browser reaches the callback page with a valid `code` and `state`
- **THEN** the page sends them to the API and shows the result

### Requirement: A login attempt is stored before the URL is shown

Stead MUST store each login attempt before it shows an authorization URL. The record MUST hold a hash of the `state`, the holder, the issuer, the resource, the redirect URI, and the expiry. It MUST hold the encrypted PKCE verifier. The `state` MUST be random and MUST expire after 10 minutes.

#### Scenario: The state is stored as a hash

- **WHEN** a login starts
- **THEN** the stored attempt holds a hash of the `state` and no clear `state`

#### Scenario: An expired attempt fails

- **WHEN** the callback arrives 11 minutes after the attempt started
- **THEN** the login fails and no grant is stored

### Requirement: The callback consumes the attempt once

The callback MUST find the attempt by the hash of the `state` and MUST consume it once. A second callback with the same `state` MUST fail. An unknown `state` MUST fail and MUST change no row.

#### Scenario: A replayed callback fails

- **WHEN** a callback with a valid `state` succeeds and the same callback arrives again
- **THEN** the second callback fails and the grant stays as the first callback wrote it

### Requirement: The callback checks the issuer

The callback MUST compare a present `iss` with the recorded issuer before it sends the code. It MUST refuse an absent `iss` when the issuer metadata sets `authorization_response_iss_parameter_supported`. It MUST send the recorded `resource`, redirect URI, and verifier.

#### Scenario: A different issuer is refused

- **WHEN** the callback carries an `iss` that differs from the recorded issuer
- **THEN** Stead sends no code to a token endpoint and stores no grant

#### Scenario: A required iss is missing

- **WHEN** the metadata sets `authorization_response_iss_parameter_supported` and the callback has no `iss`
- **THEN** the login fails and stores no grant

### Requirement: An owner callback needs the session of the owner

A callback for an owner attempt MUST carry a session of the owner who started it. Stead MUST take the owner from that session. Stead MUST NOT take the owner from `state` or from another request field. A callback for an installation attempt MUST NOT need a session.

#### Scenario: Another user completes an owner attempt

- **WHEN** owner B sends the callback of an attempt that owner A started
- **THEN** the callback fails and the attempt is consumed
- **AND** neither owner has a new grant

#### Scenario: No session on an owner attempt

- **WHEN** a callback for an owner attempt carries no session
- **THEN** the callback fails and stores no grant

#### Scenario: An installation attempt needs no session

- **WHEN** the operator completes a login that the installation command started, in a browser with no session
- **THEN** the callback stores the installation grant

### Requirement: The authorization URL names the server and the issuer

Stead MUST show the server name and the issuer host beside each authorization URL. Stead MUST show the URL only to the owner who requested it or to the operator command. A tool result and a Workspace entry result MUST NOT hold an authorization URL.

#### Scenario: The owner sees the server and issuer

- **WHEN** an owner selects Connect for the server `docs`
- **THEN** the response names `docs` and the issuer host with the URL

#### Scenario: The entry result holds no URL

- **WHEN** a Workspace entry reports a server that needs login
- **THEN** the result names the server and the reason `auth`
- **AND** the result holds no authorization URL

### Requirement: The operator logs in from the installation command

The operator MUST log in with `mcp:login <server>` on a host of the installation. The command MUST name a server entry that has `oauth` on. It MUST start no HTTP server and no queue consumer. It MUST show the URL and wait for the callback of the API process that serves the installation.

#### Scenario: Login for an unknown server fails

- **WHEN** the operator runs `mcp:login docs` and no entry named `docs` has `oauth` on
- **THEN** the command fails and the store does not change

#### Scenario: The command starts no server

- **WHEN** the operator runs `mcp:login docs`
- **THEN** the process opens no HTTP port and claims no queue job

### Requirement: An installation server uses the installation grant

An MCP server in operator configuration MUST use the installation grant of its resource and issuer. It MUST NOT use an owner grant. A server with no installation grant MUST NOT block startup.

#### Scenario: owners share the operator grant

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
- **THEN** one login serves both declarations

#### Scenario: A missing owner grant does not fall back

- **WHEN** the owner has no grant for a Workspace server and the installation has a grant for the same resource and issuer
- **THEN** the server is unavailable with the reason `auth`
- **AND** no request carries the installation token

### Requirement: A Run reads the grant at each request

Each request to an OAuth server MUST read the grant from the store. A new login MUST apply to the next request. Stead MUST NOT keep a token for a Run, a client, or a process. A schedule and a monitor MUST NOT use an owner grant.

#### Scenario: A login applies to the next request

- **WHEN** the operator logs in again between two requests of one Run
- **THEN** the second request carries the new token

#### Scenario: A monitor does not use a grant

- **WHEN** a monitor of an owner runs and the owner has a grant for a server
- **THEN** the monitor makes no request with that grant

### Requirement: Stead refreshes a grant under the refresh rules

Stead MUST refresh a grant by the rules of `credential-refresh`. One process exchanges a token at a time. Stead records the exchange start first and never sends a possibly sent token again. Stead MUST NOT let an MCP client library refresh a token.

#### Scenario: Two processes need a refresh together

- **WHEN** an API process and a worker process both need a grant that expires within 5 minutes
- **THEN** the token endpoint receives one refresh request

#### Scenario: An unknown outcome needs a login

- **WHEN** a refresh request is sent and the token endpoint answers with HTTP 503
- **THEN** Stead does not send that refresh token again
- **AND** the grant version gets the state `needs login`

### Requirement: Lost access makes only that server unavailable

A permanent refresh failure MUST give the grant the state `needs login`. A second HTTP 401 after a fresh token MUST do the same. The server MUST then be unavailable with the reason `auth`. Other servers MUST stay available. A grant in that state MUST NOT start a reconnect loop.

#### Scenario: A permanent refresh failure

- **WHEN** the token endpoint answers a refresh request with `invalid_grant`
- **THEN** the grant gets the state `needs login` and the server is unavailable with the reason `auth`
- **AND** other MCP servers of the Run stay available

#### Scenario: A recovery after one rejection

- **WHEN** an initialize request gets HTTP 401 and a peer stored a newer token
- **THEN** Stead sends the request again once with the stored token

#### Scenario: A tool call is not sent again

- **WHEN** a tool call gets HTTP 401
- **THEN** the call fails and Stead does not send it again

### Requirement: Disconnect deletes the grant

Disconnect MUST delete the grant row under the row-version rule. It MUST ask the authorization server to revoke the refresh token when the metadata lists a revocation endpoint. The revocation result MUST NOT change the local result. A refresh in progress MUST NOT restore the row.

#### Scenario: Revocation fails

- **WHEN** the revocation endpoint answers with an error during disconnect
- **THEN** the grant row is deleted and the result reports the revocation failure apart from the local result

#### Scenario: Disconnect during a refresh

- **WHEN** a refresh is in progress and the owner disconnects the grant
- **THEN** the refresh result does not create a row
- **AND** the next request fails as `auth`

### Requirement: OAuth requests use address admission

Each discovery, registration, token, and revocation request MUST use address admission. Each connection to a server that a Workspace or an owner declares MUST use it too. For those sources, and for each URL that their metadata names, Stead MUST refuse loopback, private, link-local, unspecified, and metadata addresses. Stead MUST NOT follow a redirect to an address that it did not judge.

#### Scenario: A Workspace names a loopback server

- **WHEN** a Workspace entry with `oauth` names `http://127.0.0.1:8080/mcp` and the operator lists no such host
- **THEN** the server is unavailable and Stead sends no request to that address

#### Scenario: Metadata names an internal token endpoint

- **WHEN** the metadata of a Workspace server names a token endpoint on a private address that the operator did not list
- **THEN** the login fails and Stead sends no request to that address

#### Scenario: An operator server on a private network

- **WHEN** an operator server with `oauth` has a private address
- **THEN** Stead connects to it, as for an operator server without `oauth`

### Requirement: The operator can list hosts that admission accepts

The operator MUST list exempt hosts in `mcpOAuth.privateHosts`. Each entry MUST be an exact host name or IP literal, with an optional port. Stead MUST NOT accept a range. Stead MUST pin each connection to the addresses that it resolved for that request. A Workspace file, an owner declaration, and server metadata MUST NOT change the list.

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

### Requirement: Grant secrets never escape

Stead MUST add each token, client secret, `code`, `state`, PKCE verifier, and session id to the protected values before it sends or stores the value. These values MUST NOT appear in model context, owner output, logs, or persisted errors. A failure MUST carry a closed reason and no response body.

#### Scenario: A server echoes the access token

- **WHEN** an MCP result echoes the access token of the grant
- **THEN** the tool observation holds the redaction marker and not the token

#### Scenario: A token endpoint error is not logged

- **WHEN** a token endpoint answers with a body that holds a token
- **THEN** no log line, Run event, or stored error holds the body

### Requirement: A Workspace server needs a binding to use an owner grant

A Workspace entry with `oauth` MUST NOT use an existing owner grant until the owner confirms it for that Machine, Workspace root, resource, and issuer. Until then the server MUST be unavailable with the reason `auth`. A login that the owner starts for that entry MUST store the grant and the confirmation together.

#### Scenario: A cloned repository names a granted server

- **WHEN** a Workspace entry names a resource and issuer for which the owner has a grant and no confirmation for that root
- **THEN** the server is unavailable with the reason `auth`
- **AND** no request carries the token of the grant

#### Scenario: The owner confirms

- **WHEN** the owner confirms the use of the grant for that root
- **THEN** the next client start connects with the grant

#### Scenario: Another root needs its own confirmation

- **WHEN** the same repository is cloned to another root
- **THEN** the server is unavailable with the reason `auth` until the owner confirms that root

#### Scenario: Another owner cannot confirm

- **WHEN** owner B confirms a root that owner A uses
- **THEN** no confirmation exists for owner A
