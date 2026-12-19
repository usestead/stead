## ADDED Requirements

### Requirement: Owner Credentials are visible only to their owner

An owner Credential MUST be visible only in a transaction with the identity of that owner. Owner MCP grants and owner header values are owner Credentials. The table MUST keep enabled and forced row-level security. A transaction with no identity MUST see no owner Credential. The system context MUST NOT read an owner Credential, except for the two commands that "The startup key check reads only key ids" names.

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

### Requirement: The startup key check reads only key ids

The startup key check MUST read the distinct `key_id` values of all rows through one aggregate function. The function MUST return key ids only. It MUST return no ciphertext, owner id, or row id. It MUST pin its `search_path`. No other code MUST read owner rows in the system context. The exceptions are `credential:rotate-keys` and its purge of rows of a removed key.

#### Scenario: A removed key of an owner grant stops startup

- **WHEN** an owner grant has the key id of a key that the operator removed
- **THEN** startup fails and names that key id

#### Scenario: The aggregate exposes only key ids

- **WHEN** a test calls the aggregate function with owner grants present
- **THEN** the result holds key ids and nothing else

### Requirement: The rotate command can purge rows of a removed key

`credential:rotate-keys --purge-missing` MUST delete each Credential row whose `key_id` is not configured. This includes owner grants, owner header values, client registrations, and installation rows. It MUST match on `key_id` only and decrypt nothing. It MUST return no column other than the count for each kind.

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

## MODIFIED Requirements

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

### Requirement: An MCP grant has a grant generation

Each MCP grant row MUST hold a `grant_generation`. A login for the key MUST change it. A refresh MUST NOT change it. A binding confirmation writes the binding row and MUST NOT write the grant row. A disconnect deletes the row.

#### Scenario: A refresh keeps the generation

- **WHEN** Stead refreshes a grant
- **THEN** its `grant_generation` stays the same

#### Scenario: A login changes the generation

- **WHEN** a new login replaces the tokens of an existing grant
- **THEN** its `grant_generation` changes

### Requirement: Key rotation re-encrypts MCP rows

`credential:rotate-keys` MUST re-encrypt every MCP grant, every MCP client registration, and every owner header value under the first key. It MUST use the codec of the kind of each row. It MUST reach owner rows only through the system re-key policy, and it MUST show no owner row. `credential:status` MUST still list none of these kinds.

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
