# credential-store Specification

## Purpose

The installation stores external service secrets as Credentials in one encrypted store. Configured providers and operator commands use these Credentials without exposing their values.

## Requirements

### Requirement: Config references name the installation Credentials

A provider entry `credential` field and a `{credential:<name>}` provider header MUST name an installation Credential. The config file MUST NOT declare Credentials in another place. The consumer type MUST set the kind: an `openai-codex` provider entry gives `openai-codex`, and each other reference gives `api-key`. A name with two kinds MUST fail startup and name both paths. Startup MUST NOT require a stored Credential for a name.

#### Scenario: A referenced Credential with no login starts

- **WHEN** an `openai-codex` provider entry sets `credential` to `codex`, and the store holds no `codex` Credential
- **THEN** startup succeeds
- **AND** the provider entries that do not use `codex` serve requests

#### Scenario: A stored Credential needs no config reference

- **WHEN** the store holds a Credential that no config reference names
- **THEN** startup succeeds
- **AND** `credential:status` does not list that Credential

#### Scenario: One name with two kinds fails startup

- **WHEN** an `openai-codex` provider entry and an `openrouter` provider entry both set `credential` to `shared`
- **THEN** startup fails and names the `credential` path of each provider entry

#### Scenario: A header and a Codex provider share a name

- **WHEN** a provider header is `{credential:codex}`, and an `openai-codex` provider entry sets `credential` to `codex`
- **THEN** startup fails and names the header path and the `credential` path

#### Scenario: A blank Credential name fails startup

- **WHEN** a provider entry sets `credential` to a blank string
- **THEN** startup fails and names that `credential` path

### Requirement: Owner and MCP grants need no config reference

A Credential that its owner flow or MCP server flow creates MUST NOT need a config reference. Credential commands MUST operate only on names that config references. A command for another name MUST fail and change no row.

#### Scenario: A command refuses a name that config does not reference

- **WHEN** the operator runs `credential:import gw`, and no config reference names `gw`
- **THEN** the command fails, says that config does not reference `gw`, and the store does not change

### Requirement: The operator lists Credential keys

The config file MUST accept an optional `credentialStore.keys` array of strings with `{env:…}` or `{path:…}` interpolation. Each resolved value MUST decode from base64 to exactly 32 bytes. An invalid key MUST fail startup, name its index, and show no value. Each key MUST be a member of the configured credential set. The first key MUST encrypt. Every listed key MUST decrypt.

#### Scenario: A short key fails startup

- **WHEN** `credentialStore.keys[0]` resolves to the base64 form of 16 bytes
- **THEN** startup fails, names `credentialStore.keys[0]`, and shows no value

#### Scenario: Two keys load in order

- **WHEN** `credentialStore.keys` holds two valid keys
- **THEN** a new write uses the first key, and a row that the second key encrypted still decrypts

### Requirement: Startup refuses stored Credentials that the keys cannot decrypt

At startup each API process, worker process, and Credential command that decrypts MUST read the key id of each stored Credential. A key id that no Credential key has MUST fail startup and name that key id. A stored Credential with no `credentialStore.keys` MUST also fail startup. An installation with no stored Credential MUST start without `credentialStore.keys`. With no config file, startup MUST NOT read the store, because no reference can use a Credential.

#### Scenario: A removed key stops startup

- **WHEN** a stored Credential has the key id of a key that the operator removed from `credentialStore.keys`
- **THEN** startup fails and names that key id
- **AND** no request uses a Credential

#### Scenario: No stored Credential needs no key

- **WHEN** the store holds no Credential and the config file has no `credentialStore.keys`
- **THEN** startup succeeds

#### Scenario: No config file skips the key check

- **WHEN** the store holds a Credential and no config file exists
- **THEN** startup succeeds on the built-in defaults, as `instance-config` requires

#### Scenario: A stored Credential without keys stops startup

- **WHEN** the store holds a Credential, and the config file exists and has no `credentialStore.keys`
- **THEN** startup fails and says that `credentialStore.keys` is necessary

### Requirement: Installation Credentials are visible only in the system context

Stored Credentials MUST use one table with enabled and forced row-level security. An installation Credential MUST have no owner. A transaction without the trusted system marker MUST NOT read or write it. An owner transaction and a transaction with no identity MUST see no installation Credential. A request field MUST NOT set the system marker.

#### Scenario: An owner reads an installation Credential

- **WHEN** a transaction with the identity of an authenticated owner reads the Credential table
- **THEN** it sees no installation Credential row

#### Scenario: A transaction with no identity reads the table

- **WHEN** a transaction with no identity and no system marker reads the Credential table
- **THEN** it sees no row

#### Scenario: An owner inserts an installation Credential

- **WHEN** a transaction with the identity of an owner inserts a row with no owner
- **THEN** the database refuses the insert

#### Scenario: An owner changes or deletes an installation Credential

- **WHEN** a transaction with the identity of an owner updates or deletes an installation Credential
- **THEN** the statement changes no row, and the stored row stays the same

#### Scenario: A request cannot set the system marker

- **WHEN** an authenticated request carries a header or a body field named `app.credential_system` with the value `1`
- **THEN** no transaction of that request has the system marker, and the request sees no installation Credential

#### Scenario: An owner uses a provider with a Credential

- **WHEN** an authenticated owner sends to a model whose provider entry uses a stored Credential
- **THEN** the Run uses the Credential
- **AND** no response, event, or Chat record shows its value, its account id, or its account label

### Requirement: A stored Credential is encrypted and bound to its row

Stead MUST encrypt the secret payload with AES-256-GCM and a new random 96-bit nonce before it writes a row. The row MUST keep the key id and the payload format version beside the ciphertext. The associated data MUST hold the row id, the owner, the name, the service, the kind, and the format version. For an MCP row it MUST also hold the resource and the issuer. A ciphertext copied to another row MUST NOT decrypt.

#### Scenario: A database dump holds no secret

- **WHEN** a dump of the Credential table is read without the Credential keys
- **THEN** it shows the names, kinds, services, states, and expiry times
- **AND** it holds no token, key, or account id as plain text

#### Scenario: A copied ciphertext does not decrypt

- **WHEN** a test copies the ciphertext, key id, and format version of an installation Credential into an owner row
- **THEN** decryption of the owner row fails
- **AND** no plain text of the payload is returned or logged

#### Scenario: A swap of two names does not decrypt

- **WHEN** a test swaps the names of two stored `api-key` Credentials in the table
- **THEN** decryption of both rows fails, and no request sends the key of one Credential for the other

#### Scenario: A changed ciphertext does not decrypt

- **WHEN** one byte of a stored ciphertext or its authentication tag changes
- **THEN** decryption fails, and the request that needs the Credential fails as `auth`

#### Scenario: A grant moved to another resource does not decrypt

- **WHEN** a test changes the resource or the issuer of an MCP grant row
- **THEN** decryption of that row fails

### Requirement: Credential writes are conditional on the row version

Each stored Credential MUST have a version. Each write of the payload, the state, or the key id MUST increment it. The refresh lease MUST change without an increment. A refresh, a login, an import, a disconnect, and a re-encryption MUST write only when the row has the version that they read. A write that finds another version MUST NOT overwrite it. The payload format version MUST stay separate from the row version.

#### Scenario: A stale write changes no row

- **WHEN** two writers read version 4 of a Credential, and the first writer writes version 5
- **THEN** the write of the second writer changes no row
- **AND** the stored Credential stays at version 5

### Requirement: Values read from the store are protected

A value that Stead reads from the store or receives from a token endpoint MUST join the configured credential set of the process. It MUST join before Stead sends, logs, or stores it. The gate of `instance-config` applies. This rule covers API keys, access tokens, refresh tokens, id tokens, and provider account ids. A member MUST stay in the set until the process stops.

#### Scenario: A refreshed token is redacted from a tool result

- **WHEN** a refresh stores a new access token, and a later `bash` result prints that token
- **THEN** the tool observation holds `[REDACTED]` and not the token

#### Scenario: A replaced value stays protected

- **WHEN** an upstream failure echoes an access token that a later refresh replaced
- **THEN** the failure message holds `[REDACTED]` and not the old token

#### Scenario: An echoed account id is redacted

- **WHEN** an upstream failure of a Codex request echoes the account id of its Credential
- **THEN** the Run error, its Run event, and its log line hold no account id

### Requirement: Every lane reads a stored key at each request

A provider entry with `credential` MUST read its stored key at each request. This rule covers Run steps, compaction, title generation, hosted web search, decision, rerank, and embedding requests. A replaced key MUST apply to the next request without a restart. Stead MUST NOT keep a stored key for a Run, a client, or a process.

#### Scenario: A replaced key applies to the next step

- **WHEN** the operator imports a new key for a Credential between two steps of a Run
- **THEN** the next step sends the new key
- **AND** no process restarts

#### Scenario: A rerank request uses a stored key

- **WHEN** a `rerankModels[]` entry uses a provider entry whose `credential` names a stored `api-key` Credential
- **THEN** each rerank request carries that key as its bearer token

#### Scenario: An embedding request uses a stored key

- **WHEN** an `embeddingModels[]` entry uses a provider entry whose `credential` names a stored `api-key` Credential
- **THEN** each embedding request carries that key

#### Scenario: A decision request uses a stored key

- **WHEN** a `decisionModels[]` entry uses a provider entry whose `credential` names a stored `api-key` Credential
- **THEN** each decision request carries that key

### Requirement: An unusable Credential fails its requests as auth

A language-model request MUST fail with the failure class `auth` when its Credential is not stored, needs login, has another kind, or does not decrypt. The request MUST NOT reach the model endpoint. Other provider entries MUST stay available. A store or database failure MUST NOT be `auth`.

#### Scenario: A Credential with no login fails only its Runs

- **WHEN** a Run with an exact model selector uses a model whose provider entry sets `credential` to `codex`, and the store holds no `codex` Credential
- **THEN** the Run fails with `error.code` `auth`
- **AND** a Run on another provider entry completes

#### Scenario: A login after the failure works without a restart

- **WHEN** the operator logs in to `codex` after a Run failed as `auth`, and the owner sends again
- **THEN** the new Run uses the new Credential, and no process restarts

### Requirement: The failure of an unusable Credential names it

The owner-visible message MUST name the Credential and say that the operator must renew it. It MUST NOT show a command, a token, a key, or an account id. The process log MUST name the Credential and the operator command that renews it. A restart MUST NOT start a login.

#### Scenario: The owner sees the Credential name

- **WHEN** a Run with an exact model selector fails because the `codex` Credential needs login
- **THEN** the owner-visible error names `codex` and says that the operator must renew it
- **AND** the log line names `codex` and the `credential:login codex` command

### Requirement: Credential commands run inside the installation

Credential commands MUST run on a host or container of the installation, with its config file, its database, and its Credential keys. A command MUST NOT start the HTTP server or a queue consumer. A command MUST NOT require a Stead user session. Stead MUST NOT offer a remote API for these commands.

#### Scenario: A command starts no worker

- **WHEN** the operator runs `credential:status`
- **THEN** the process opens no HTTP port and claims no queue job

### Requirement: The operator imports a static key from standard input

The import command MUST read the key of an `api-key` Credential from standard input. It MUST NOT accept the key as an argument or an environment variable. It MUST NOT echo the key or write it to a log. It MUST refuse a blank key and a key with CR, LF, or NUL. An import for a stored Credential MUST replace it under the row-version rule. An import for another kind MUST fail.

#### Scenario: An imported key serves a request

- **WHEN** the operator pipes a key into `credential:import gw` and a Run uses a provider whose `credential` is `gw`
- **THEN** the Run request carries that key
- **AND** no argument, log line, or terminal echo of the command holds the key

#### Scenario: An import replaces a stored key

- **WHEN** the operator imports a second key for `gw`
- **THEN** the stored version increments, and the next request carries the second key

#### Scenario: An import refuses a blank key

- **WHEN** the operator runs `credential:import gw` with an empty standard input
- **THEN** the command fails, shows no value, and the store does not change

#### Scenario: An import cannot write a login

- **WHEN** the operator runs `credential:import codex`, and an `openai-codex` provider entry references `codex`
- **THEN** the command fails, and the store does not change

### Requirement: The operator reads the Credential status

The status command MUST list each Credential name that config references. Each line MUST show the name, the derived kind, the state, the account label, and the access-token expiry when they exist. The state MUST be `not stored`, `active`, `needs login`, or `key missing`. Status MUST NOT show a secret, a key, or a provider account id.

#### Scenario: Status shows a Credential that needs login

- **WHEN** a permanent refresh failure marked `codex`, and the operator runs `credential:status`
- **THEN** the line for `codex` shows the state `needs login`
- **AND** no line shows a token or an account id

### Requirement: The operator disconnects a Credential

The disconnect command MUST delete the stored installation Credential of a referenced name under the row-version rule. After the delete, a new request MUST NOT use it. A request that Stead already sent can finish under the Run rules. If the provider supports revocation, the command MUST report the revocation result apart from the local result.

#### Scenario: Disconnect during a refresh

- **WHEN** a refresh exchange is in progress and the operator disconnects the Credential
- **THEN** the refresh result does not create or restore a row
- **AND** the next request fails as `auth`

### Requirement: The operator re-encrypts stored Credentials offline

The rotate command MUST re-encrypt each stored Credential with the first Credential key, under the row-version rule. Its write MUST also require that no refresh lease or exchange start is held. It MUST skip and report a row that fails that condition. It MUST then report each row that another key encrypted. An interrupted rotation MUST leave each row decryptable with the configured keys. A second run MUST complete the rotation.

The command MUST report an installation row by its service and kind, as before. It MUST report owner rows only as counts for each kind. It MUST NOT show an owner id, a server name, a resource, or a row id of an owner row. This applies to skipped rows and to rows on another key.

#### Scenario: Rotation moves each row to the first key

- **WHEN** `credentialStore.keys` holds a new key first and the old key second, and the operator runs `credential:rotate-keys`
- **THEN** each row has the key id of the new key
- **AND** the command reports zero rows on another key

#### Scenario: An interrupted rotation completes on a second run

- **WHEN** the rotate command stops after it re-encrypted part of the rows
- **THEN** each row decrypts with the configured keys
- **AND** a second run moves the other rows to the first key

#### Scenario: A rotation during a refresh

- **WHEN** the operator runs `credential:rotate-keys` while a process holds the refresh lease of a Credential
- **THEN** the command skips that row and reports it
- **AND** the refresh result stays stored, and a second run moves the row to the first key

#### Scenario: A row that a stale writer wrote is reported

- **WHEN** a process whose `credentialStore.keys` lists the old key first refreshes a Credential after the rotation
- **THEN** a second run of the rotate command reports that row and moves it to the first key

#### Scenario: A skipped owner row is only counted

- **WHEN** the rotate command skips an owner grant because a process holds its refresh lease
- **THEN** the output counts one skipped row of the kind `oauth`
- **AND** it shows no owner id, server name, resource, or row id

### Requirement: A write without Credential keys fails

A login or an import MUST fail when `credentialStore.keys` is empty or absent. The command MUST change no row. Its message MUST say that `credentialStore.keys` is necessary.

#### Scenario: An import before the keys are configured

- **WHEN** the operator runs `credential:import gw` and the config file has no `credentialStore.keys`
- **THEN** the command fails, says that `credentialStore.keys` is necessary, and stores nothing

### Requirement: Status and disconnect work without a decryption key

`credential:status` and `credential:disconnect` MUST start when a stored key id has no configured key. Status MUST NOT decrypt a payload, and MUST show such a row as `key missing`. Disconnect MUST decrypt a row only when its key is configured, to revoke the grant. Disconnect of a row without its key MUST delete it and MUST report that revocation was not attempted.

#### Scenario: Disconnect with the key revokes the grant

- **WHEN** the key of a stored `codex` Credential is configured, and the operator runs `credential:disconnect codex`
- **THEN** the command decrypts the row, deletes it, and sends its refresh token for revocation

#### Scenario: Disconnect after a lost key

- **WHEN** a stored Credential has a key id that no configured key has, and the operator runs `credential:disconnect gw`
- **THEN** the command deletes the row and reports that revocation was not attempted
- **AND** the API process and the worker process then start

### Requirement: An unusable Credential on a side lane

A decision or rerank request whose Credential is unusable MUST be `unavailable` with the fixed reason `credential`, with no retry. An embedding request whose Credential is unusable, or whose stored key gets HTTP 401, MUST be a transient failure. It MUST NOT record a terminal failure of the document.

#### Scenario: An embedding Credential imported later

- **WHEN** documents wait for embeddings while their Credential is not stored, and the operator then imports it
- **THEN** no document has a terminal embedding failure, and a later attempt embeds them

### Requirement: An MCP grant has one row for each holder, resource, and issuer

The store MUST hold at most one MCP grant for each holder, resource, and issuer. The holder is the installation or one owner. Stead MUST key a grant by the canonical form of `resource` and by the exact `issuer` string. A login for an existing key MUST update that row under the row-version rule.

#### Scenario: A direct second insert fails

- **WHEN** a transaction inserts a second installation grant with the same resource and issuer
- **THEN** the database refuses the insert

#### Scenario: A login updates the existing row

- **WHEN** the operator logs in again for an existing installation grant
- **THEN** the store updates that row and holds no second row

#### Scenario: Two spellings are one key

- **WHEN** a login stores a grant for the resource `https://Example.com:443/mcp/` and another login uses `https://example.com/mcp` with the same issuer
- **THEN** the second login updates the grant of the first, and the store holds one row

#### Scenario: Two owners hold separate grants

- **WHEN** two owners log in to the same resource and issuer
- **THEN** the store holds two rows, one for each owner

### Requirement: An MCP grant payload records its origin

The encrypted payload of an MCP grant MUST hold the exact `resource` and `issuer` strings and the token endpoint. It MUST also hold the client id and the token endpoint authentication method of the login. It MUST hold the access token and, when issued, the refresh token. The row key MUST use the canonical resource, not the exact resource string.

#### Scenario: The payload records the client

- **WHEN** a login completes with a registered client
- **THEN** the stored payload holds the client id and the token endpoint of that login

### Requirement: An MCP client registration is an installation row for each issuer

The store MUST hold at most one registered client for each issuer. The row MUST have no owner and no resource. Only the system context MUST read or write it. A registration MUST NOT appear in `credential:status`.

#### Scenario: Status lists no registration

- **WHEN** the operator runs `credential:status` while a client registration and an installation grant exist
- **THEN** the output names neither row

#### Scenario: An owner cannot read the registration

- **WHEN** a transaction with the identity of an owner reads the client registration of an issuer
- **THEN** it sees no row

### Requirement: Key rotation re-encrypts MCP rows

`credential:rotate-keys` MUST re-encrypt every MCP grant, every MCP client registration, and every owner header value under the first key. It MUST use the codec of the kind of each row. It MUST reach owner rows only through the re-key policy, which needs the re-key marker. It MUST show no owner row. `credential:status` MUST still list none of these kinds.

#### Scenario: An old key is retired after rotation with MCP rows

- **WHEN** an installation grant and a client registration are encrypted under a key that is no longer first, and the operator runs `credential:rotate-keys`
- **THEN** both rows are encrypted under the first key and open with it
- **AND** the command reports no row left under another key, so the operator can remove the old key

#### Scenario: Rotation moves an owner grant

- **WHEN** the operator runs `credential:rotate-keys` with a new first key while owner grants exist
- **THEN** each of those rows has the key id of the new key

#### Scenario: Status lists no owner row

- **WHEN** the operator runs `credential:status` while owner grants exist
- **THEN** the output holds no owner row

### Requirement: An MCP grant has a grant generation

Each MCP grant row MUST hold a `grant_generation`. A login for the key MUST change it. A refresh MUST NOT change it. A binding confirmation writes the binding row and MUST NOT write the grant row. A disconnect deletes the row.

#### Scenario: A refresh keeps the generation

- **WHEN** Stead refreshes a grant
- **THEN** its `grant_generation` stays the same

#### Scenario: A login changes the generation

- **WHEN** a new login replaces the tokens of an existing grant
- **THEN** its `grant_generation` changes

### Requirement: Owner Credentials are visible only to their owner

An owner Credential MUST be visible only in a transaction with the identity of that owner. Owner MCP grants and owner header values are owner Credentials. The table MUST keep enabled and forced row-level security. A transaction with no identity MUST see no owner Credential. The system context MUST NOT read an owner Credential, except for the two commands that "The startup key check reads only key ids" names. Each of these commands MUST use its own marker: `app.credential_rekey` for rotation, and `app.credential_purge` for the purge. Each command MUST set its marker transaction-local, with `set_config(name, '1', true)`. The system marker `app.credential_system` alone MUST NOT give access to an owner row. Code other than the rotate command MUST NOT set the re-key marker. Code other than the purge MUST NOT set the purge marker.

#### Scenario: Another owner reads a grant

- **WHEN** owner B reads the Credential table
- **THEN** B sees no grant of owner A

#### Scenario: Another owner changes or deletes a grant

- **WHEN** owner B updates or deletes a row that holds a grant of owner A
- **THEN** the statement changes no row

#### Scenario: Another owner inserts a grant for A

- **WHEN** owner B inserts a row whose owner is owner A
- **THEN** the database refuses the insert

#### Scenario: No identity sees no grant

- **WHEN** a transaction with no identity and no system marker reads the table
- **THEN** it sees no owner Credential

#### Scenario: The system marker alone sees no owner row

- **WHEN** a transaction sets the system marker `app.credential_system` and no other marker, and reads, updates, or deletes rows of the table
- **THEN** it sees and changes no owner Credential

### Requirement: The startup key check reads only key ids

The startup key check MUST read the distinct `key_id` values of all rows through one aggregate function. The function MUST return key ids only. It MUST return no ciphertext, owner id, or row id. It MUST pin its `search_path`. Other code MUST NOT read owner rows in the system context. The exceptions are `credential:rotate-keys` and its purge of rows of a removed key.

#### Scenario: A removed key of an owner grant stops startup

- **WHEN** an owner grant has the key id of a key that the operator removed
- **THEN** startup fails and names that key id

#### Scenario: The aggregate exposes only key ids

- **WHEN** a test calls the aggregate function with owner grants present
- **THEN** the result holds key ids and nothing else

### Requirement: The rotate command can purge rows of a removed key

`credential:rotate-keys --purge-missing` MUST delete each Credential row whose `key_id` is not configured. This includes owner grants, owner header values, client registrations, and installation rows. It MUST match on `key_id` only and decrypt nothing. It MUST return no column other than the count for each kind.

The purge MUST use one database function. `PUBLIC` MUST NOT have EXECUTE on it. The function MUST refuse to run unless the purge marker is set. It MUST also refuse to run when an owner identity or the system marker is set. A request path MUST NOT set the purge marker. The purge MUST set the marker transaction-local, so it ends with the purge transaction.

#### Scenario: The purge lets startup succeed

- **WHEN** an owner grant has the key id of a removed key and the operator runs the purge with `--confirm`
- **THEN** the row is deleted and the next startup succeeds

#### Scenario: The purge removes nothing when every key is present

- **WHEN** every row has the key id of a configured key and the operator runs the purge with `--confirm`
- **THEN** no row is deleted and each count is zero

#### Scenario: The purge output holds no owner id

- **WHEN** the purge deletes owner grants
- **THEN** the output shows counts for each kind and no owner id, server name, or row id

#### Scenario: An owner identity cannot purge

- **WHEN** a transaction of the runtime role with an owner identity calls the purge function with any key ids
- **THEN** the call fails and no row changes

#### Scenario: The system marker cannot purge

- **WHEN** a transaction of the runtime role with the system marker and no purge marker calls the purge function
- **THEN** the call fails and no row changes

#### Scenario: An owner logs in again after a purge

- **WHEN** the purge deleted the grant of an owner
- **THEN** the owner sees `not stored` and can log in again

### Requirement: The purge is safe to run

The purge MUST refuse to run when no key is configured or the configuration cannot be read. Without `--confirm` it MUST delete nothing and print the counts that it would delete. It MUST pass the missing key ids explicitly: the key ids in use minus the configured keys.

#### Scenario: An empty key ring stops the purge

- **WHEN** the operator runs the purge with no configured key
- **THEN** the command fails and deletes nothing

#### Scenario: A dry run deletes nothing

- **WHEN** the operator runs the purge without `--confirm` and rows of a removed key exist
- **THEN** the command prints the counts and deletes no row

### Requirement: OAuth login rows belong to one owner

Each OAuth login row MUST have an owner. A row MUST be visible only under the identity of that owner, with enabled and forced row-level security. A transaction with no identity MUST see no login row. An installation login MUST have no row.

#### Scenario: Another owner reads a login

- **WHEN** owner B reads the OAuth login table
- **THEN** B sees no login of owner A

#### Scenario: Another owner consumes a login

- **WHEN** owner B tries to delete the login row of owner A
- **THEN** the statement changes no row

#### Scenario: Another owner inserts a login for A

- **WHEN** owner B inserts a login row whose owner is owner A
- **THEN** the database refuses the insert

#### Scenario: No identity sees no login

- **WHEN** a transaction with no identity reads the OAuth login table
- **THEN** it sees no row

### Requirement: An owner header value is one owner Credential row

The header value of an owner-declared server MUST be one owner Credential row of the service `mcp` and the kind `header`. The row MUST belong to the owner and to one declaration. It MUST record the origin of the declared URL, and the associated data MUST bind that origin. The row MUST have no issuer. The encrypted payload MUST hold the header name and the value. A delete of the declaration MUST delete the row.

#### Scenario: A header value moved to another origin does not decrypt

- **WHEN** a test changes the recorded origin of a header row
- **THEN** decryption of that row fails and Stead sends no header

#### Scenario: A deleted declaration leaves no header row

- **WHEN** an owner deletes a declaration that has a header value
- **THEN** the store holds no header row for that declaration

#### Scenario: Another owner reads a header value

- **WHEN** owner B reads the Credential table while owner A has a header value
- **THEN** B sees no header row of owner A

#### Scenario: Rotation moves a header value

- **WHEN** the operator runs `credential:rotate-keys` with a new first key while header rows exist
- **THEN** each header row has the key id of the new key, and `credential:status` lists none of them

#### Scenario: The purge counts header rows

- **WHEN** a header row has the key id of a removed key and the operator runs the purge
- **THEN** the counts show that row under the kind `header` and no owner id
