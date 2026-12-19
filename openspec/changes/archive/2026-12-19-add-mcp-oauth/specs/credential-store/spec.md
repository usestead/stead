# Spec Delta

## ADDED Requirements

### Requirement: An MCP grant has one row for each holder, resource, and issuer

The store MUST hold at most one MCP grant for each holder, resource, and issuer. The holder is the installation or one owner, and Stead writes only installation grants. Stead MUST key a grant by the canonical form of `resource` and by the exact `issuer` string. A login for an existing key MUST update that row under the row-version rule.

#### Scenario: A direct second insert fails

- **WHEN** a transaction inserts a second installation grant with the same resource and issuer
- **THEN** the database refuses the insert

#### Scenario: A login updates the existing row

- **WHEN** the operator logs in again for an existing installation grant
- **THEN** the store updates that row and holds no second row

#### Scenario: Two spellings are one key

- **WHEN** a login stores a grant for the resource `https://Example.com:443/mcp/` and another login uses `https://example.com/mcp` with the same issuer
- **THEN** the second login updates the grant of the first, and the store holds one row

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

`credential:rotate-keys` MUST re-encrypt every MCP grant and every MCP client registration under the first key. It MUST use the codec of the kind of each row. `credential:status` MUST still list neither kind.

#### Scenario: An old key is retired after rotation with MCP rows

- **WHEN** an installation grant and a client registration are encrypted under a key that is no longer first, and the operator runs `credential:rotate-keys`
- **THEN** both rows are encrypted under the first key and open with it
- **AND** the command reports no row left under another key, so the operator can remove the old key

### Requirement: An MCP grant has a grant generation

Each MCP grant row MUST hold a `grant_generation`. A login for the key MUST change it. A refresh MUST NOT change it. A disconnect deletes the row.

#### Scenario: A refresh keeps the generation

- **WHEN** Stead refreshes a grant
- **THEN** its `grant_generation` stays the same

#### Scenario: A login changes the generation

- **WHEN** a new login replaces the tokens of an existing grant
- **THEN** its `grant_generation` changes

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
