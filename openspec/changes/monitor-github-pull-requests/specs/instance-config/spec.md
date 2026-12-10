# Spec Delta

## ADDED Requirements

### Requirement: A top-level GitHub entry holds the installation token

The optional top-level `github` entry MUST have the shape `{ token? }`. The `token` MUST be a whole-value `{env:...}` or `{path:...}` token. A literal token or an unknown field MUST fail startup. The `github` web adapter and the GitHub monitor source MUST read this one token. The system MUST send it only to `api.github.com`. The loader MUST reuse the single-pass interpolation and redaction behavior for this secret field.

#### Scenario: An unknown GitHub field fails boot

- **WHEN** the `github` entry has a `hosts` field
- **THEN** startup fails, and the error names `github.hosts`
- **AND** the system issues no GitHub request

#### Scenario: Read and monitor use one token

- **WHEN** `github.token` is set and `tools.webAdapters.github` is absent
- **THEN** a `read` of a GitHub URL and a GitHub pull request monitor both send that token to `api.github.com`
- **AND** neither sends the token to another origin

## MODIFIED Requirements

### Requirement: Web adapter configuration enables built-ins by default

The built-in web adapters are `github`, `bluesky`, `npm`, `huggingface`, `arxiv`, `stackexchange`,
`crates`, `hackernews`, `doi`, `discourse`, `devto`, `substack`, `osv`, `wikipedia`, `telegram`,
`lobsters`, `luma`, and `linkedin`. The id of a built-in adapter MUST equal its name. The `rewrite`
adapter MUST NOT be built in.

The optional `tools.webAdapters` setting MUST be `false` or an object. An absent setting, or an empty
object, MUST enable every built-in adapter. The value `false` MUST enable no adapter, built-in or
declared. Any other value, for example `true` or an array, MUST fail startup before the system serves
requests.

Each key of the object is an adapter name. A key that is a built-in name configures that adapter. A key
that is not a built-in name declares a new adapter.

The value of a built-in key MUST be `false`, `true`, or a settings object. The value `false` turns the
adapter off. The value `true` and a settings object turn it on. Only `discourse` accepts a settings object. A settings object on another built-in adapter MUST fail startup.

A built-in key MUST NOT carry `use`. Such a key MUST fail startup. The error MUST name the key and say
that it is a built-in adapter name.

The `github` adapter MUST read its token from the top-level `github` entry. A settings object on
`tools.webAdapters.github` MUST fail startup, and the error MUST name `github.token`.

The `discourse` settings object MUST have the shape `{ hosts? }`. A `hosts` value MUST be a non-empty
array of canonical lowercase hostnames without a port. It MUST replace the default forum list. Without
`hosts`, the adapter MUST use the default forum list.

A key that is not a built-in name MUST hold an object. The object MUST set `use` to `rewrite`, which is
the only kind that a file can declare. It MUST also set `hosts` and `target`, and it can set
`pathPattern`. A boolean under such a key MUST fail startup. The error MUST name the key and say that it
is not a built-in adapter name.

A declared name MUST match `^[A-Za-z][A-Za-z0-9_-]{0,55}$`. The name starts with a letter, because
JavaScript moves integer-like keys first and the file order of declared adapters matters. The pattern
rejects interpolation syntax in a name.

A declared adapter MUST NOT carry `id`. Its `hosts` value MUST be an array of exact canonical host
matches. The `pathPattern` value is an optional RE2-compatible regular expression. The loader MUST
compile it with the bounded matcher that `tools.permissions` uses. The adapter MUST search it unanchored
against the canonical path. The `target` value MUST be a literal `http` or `https` origin followed by a
path/query template. The target MUST contain no userinfo or fragment. `{path}` MUST appear only in the
path portion. It expands to the canonical path as is. `{query}` MUST appear only in the path or query
portion. It expands to `encodeURIComponent` of the canonical query without `?`. The target MUST NOT use
another placeholder. An unknown field in a settings object or a declared adapter MUST fail startup.

The resolved list MUST contain the declared adapters first, in file order. The enabled built-in adapters
MUST follow, in code order. A declared adapter therefore wins over a built-in adapter that claims the
same URL.

An invalid target, a malformed template, and an invalid, oversized, or unsupported `pathPattern` MUST
fail startup before the system serves requests. An `{env:...}` or `{path:...}` token in a non-secret
field MUST fail startup. The error MUST name the field.

#### Scenario: Absent setting enables every built-in adapter

- **WHEN** the file omits `tools.webAdapters`
- **THEN** the system enables all 18 built-in adapters, in code order
- **AND** each adapter id equals its name

#### Scenario: Empty object enables every built-in adapter

- **WHEN** the file sets `tools.webAdapters` to `{}`
- **THEN** the system enables all 18 built-in adapters, in code order
- **AND** the `discourse` adapter uses its default forum list

#### Scenario: False enables no adapter

- **WHEN** the file sets `tools.webAdapters: false`
- **THEN** the system enables no adapter, and a URL that an adapter would claim uses only the generic ladder
- **AND** a `read` contacts no adapter origin

#### Scenario: True for the whole setting fails boot

- **WHEN** the file sets `tools.webAdapters: true`
- **THEN** startup fails, and the error names `tools.webAdapters`

#### Scenario: False turns a built-in adapter off

- **WHEN** the file sets `tools.webAdapters.linkedin` to `false`
- **THEN** the system enables every built-in adapter except `linkedin`
- **AND** a LinkedIn URL uses the generic ladder

#### Scenario: True or an empty object keeps a built-in adapter on

- **WHEN** the file sets `tools.webAdapters.npm` and `github` to `true`, and `discourse` to `{}`
- **THEN** the system enables all 18 built-in adapters, in code order
- **AND** the `discourse` adapter uses its default forum list

#### Scenario: Settings object on a built-in adapter without settings fails boot

- **WHEN** the file sets `tools.webAdapters.npm` to `{}`
- **THEN** startup fails, and the error names `tools.webAdapters.npm`

#### Scenario: Built-in key carries use

- **WHEN** a built-in key such as `github` or `linkedin` holds an object with `use`
- **THEN** startup fails, and the error names the key and says that it is a built-in adapter name
- **AND** the system applies no partial adapter list

#### Scenario: Unknown name with a boolean fails boot

- **WHEN** `tools.webAdapters.linkdin` is `false`, and `linkdin` is not a built-in name
- **THEN** startup fails, and the error names `tools.webAdapters.linkdin` and says that it is not a built-in adapter name
- **AND** the system applies no partial adapter list

#### Scenario: The old array shape fails boot

- **WHEN** the file sets `tools.webAdapters` to an array
- **THEN** startup fails, and the error names `tools.webAdapters`

#### Scenario: Unknown key fails boot

- **WHEN** the file sets `tools.webAdapters.disabled` to `["linkedin"]`
- **THEN** startup fails, and the error names `tools.webAdapters.disabled`
- **AND** the system issues no adapter request

#### Scenario: Declared adapter without use fails boot

- **WHEN** a name that is not built in holds an object without `use`, or with a `use` other than `rewrite`
- **THEN** startup fails, and the error names the entry and `use`
- **AND** the system issues no adapter request

#### Scenario: Declared name that breaks the pattern fails boot

- **WHEN** a declared name is `1x`, has 57 characters, or contains `{env:NAME}`
- **THEN** startup fails, and the error names `tools.webAdapters`
- **AND** the system applies no partial adapter list

#### Scenario: Declared rewrite wins over a built-in adapter

- **WHEN** the file declares a rewrite that matches a URL that a built-in adapter also claims
- **THEN** the declared rewrite claims the URL first
- **AND** the system can contact only the declared target origin and the origins of the built-in adapters that claim the URL

#### Scenario: GitHub token uses existing secret interpolation

- **WHEN** `github.token` is `{env:GITHUB_READ_TOKEN}` or `{path:/run/secrets/github-token}`
- **THEN** startup resolves the token through the interpolation resolver
- **AND** the system writes the resolved value to no log, error, diagnostic, or model-visible note

#### Scenario: Literal GitHub token is rejected

- **WHEN** `github.token` is a literal, not an `{env:...}` or `{path:...}` token
- **THEN** startup fails, and the error names `github.token`
- **AND** the system issues no GitHub request

#### Scenario: The old GitHub token path fails boot

- **WHEN** `tools.webAdapters.github` is `{ "token": "{env:GITHUB_READ_TOKEN}" }`
- **THEN** startup fails, and the error names `tools.webAdapters.github` and `github.token`
- **AND** the system issues no GitHub request

#### Scenario: Discourse hosts replace the default list

- **WHEN** `tools.webAdapters.discourse.hosts` is `["meta.discourse.org"]`
- **THEN** the `discourse` adapter claims only that host
- **AND** a non-canonical host fails startup, and the error names `tools.webAdapters.discourse.hosts[0]`

#### Scenario: Invalid rewrite target fails boot

- **WHEN** a rewrite target is non-http(s), such as `file:///tmp/x`, or has userinfo, such as
  `https://user:secret@example.test/x`, or a fragment
- **THEN** startup fails, and the error names the declared name and `target`
- **AND** the instance does not start with that rewrite enabled

#### Scenario: Invalid rewrite target template fails boot

- **WHEN** a rewrite target places `{path}` in its scheme, host, port, or query, uses an unknown
  placeholder such as `{source}`, or has a malformed template
- **THEN** startup fails, and the error names the declared name and `target`
- **AND** the instance does not start with that rewrite enabled

#### Scenario: Invalid rewrite path pattern fails boot

- **WHEN** a declared rewrite supplies an invalid, oversized, or unsupported (for example a backreference
  or lookbehind) `pathPattern`
- **THEN** startup fails, and the error names the declared name and `pathPattern`
- **AND** the system applies no partial adapter list

#### Scenario: Non-secret interpolation fails boot

- **WHEN** `{env:HOST}` or `{path:/run/secrets/value}` appears in `hosts`, `target`, or `pathPattern`
- **THEN** startup fails, and the error names the field, before the system resolves the token
- **AND** the system applies no partial adapter list

#### Scenario: Adapter headers field fails boot

- **WHEN** a declared adapter has a `headers` field
- **THEN** startup fails, and the error names the entry and the unknown field
- **AND** the system issues no adapter request
