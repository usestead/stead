# Spec Delta

## ADDED Requirements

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

### Requirement: Owner grants are visible only to their owner

An owner grant MUST be visible only in a transaction with the identity of that owner. The table MUST keep enabled and forced row-level security. A transaction with no identity MUST see no owner grant. The system context MUST NOT use an owner grant. There are two exceptions: `credential:rotate-keys`, which re-encrypts owner rows and shows nothing, and the purge of rows of a removed key.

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
- **THEN** it sees no owner grant

### Requirement: The startup key check reads only key ids

The startup key check MUST read the distinct `key_id` values of all rows through one aggregate function. The function MUST return key ids only. It MUST return no ciphertext, owner id, or row id. It MUST pin its `search_path`. No other code MUST read owner rows in the system context. The exceptions are `credential:rotate-keys` and its purge of rows of a removed key.

#### Scenario: A removed key of an owner grant stops startup

- **WHEN** an owner grant has the key id of a key that the operator removed
- **THEN** startup fails and names that key id

#### Scenario: The aggregate exposes only key ids

- **WHEN** a test calls the aggregate function with owner grants present
- **THEN** the result holds key ids and nothing else

### Requirement: The rotate command re-encrypts owner grants

The rotate command `credential:rotate-keys` MUST re-encrypt each owner grant under the row-version rule. It and its purge are the only system-context paths to owner rows. `credential:status` MUST NOT list an owner grant.

#### Scenario: Rotation moves an owner grant

- **WHEN** the operator runs `credential:rotate-keys` with a new first key
- **THEN** each owner grant has the key id of the new key

#### Scenario: Status lists no owner row

- **WHEN** the operator runs `credential:status` while owner grants exist
- **THEN** the output holds no owner grant

### Requirement: The rotate command can purge rows of a removed key

`credential:rotate-keys --purge-missing` MUST delete each Credential row whose `key_id` is not configured. This includes owner grants, client registrations, and installation rows. It MUST match on `key_id` only and decrypt nothing. It MUST return no column other than the count for each kind.

#### Scenario: The purge lets startup succeed

- **WHEN** an owner grant has the key id of a removed key and the operator runs the purge with `--confirm`
- **THEN** the row is deleted and the next startup succeeds

#### Scenario: The purge removes nothing when every key is present

- **WHEN** every row has the key id of a configured key and the operator runs the purge with `--confirm`
- **THEN** no row is deleted and each count is zero

#### Scenario: The purge output holds no owner id

- **WHEN** the purge deletes owner grants
- **THEN** the output shows counts for each kind and no owner id, server name, or row id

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

### Requirement: An MCP grant has a grant generation

Each MCP grant row MUST hold a `grant_generation`. A login for the key MUST change it. A refresh MUST NOT change it. A binding confirmation writes the binding row and MUST NOT write the grant row. A disconnect deletes the row.

#### Scenario: A refresh keeps the generation

- **WHEN** Stead refreshes a grant
- **THEN** its `grant_generation` stays the same

#### Scenario: A login changes the generation

- **WHEN** a new login replaces the tokens of an existing grant
- **THEN** its `grant_generation` changes

### Requirement: OAuth login rows belong to one owner

Each OAuth login row MUST have an owner. A row MUST be visible only under the identity of that owner, with enabled and forced row-level security. A transaction with no identity MUST see no login row. An installation login MUST have no row.

#### Scenario: Another owner reads a login

- **WHEN** owner B reads the OAuth login table
- **THEN** B sees no login of owner A

#### Scenario: Another owner consumes a login

- **WHEN** owner B tries to delete the login row of owner A
- **THEN** the statement changes no row

#### Scenario: No identity sees no login

- **WHEN** a transaction with no identity reads the OAuth login table
- **THEN** it sees no row

## MODIFIED Requirements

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
