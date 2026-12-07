## MODIFIED Requirements

### Requirement: Enumeration skips fixed infrastructure directories

This capability governs every tree enumeration that the Machine daemon
performs. These are a pattern search walk and a directory listing, on the host Machine and on a
remote Machine. A tree enumeration MUST NOT enter a directory named `.git`,
`.jj`, `.hg`, `.svn`, or `node_modules`. The rule applies by leaf name, at any depth, to a
directory or a file. The enumeration MUST NOT open an entry that this rule
skips. An ignore rule MUST NOT decide an entry that the fixed set names. Each
surface keeps its own rendering of a skipped entry.

#### Scenario: A jj repository is not entered

- **WHEN** a walked tree holds a `.jj` directory with Markdown files below it
- **THEN** the enumeration examines no entry below `.jj`

#### Scenario: A nested repository is not entered

- **WHEN** a walked tree holds `notes/repo/.git` below the requested root
- **THEN** the enumeration examines no entry below `notes/repo/.git`

#### Scenario: A git worktree pointer file is not opened

- **WHEN** a walked tree holds a `.git` file that contains a `gitdir:` pointer
- **THEN** the enumeration does not read that file

#### Scenario: A vendored dependency tree is not entered

- **WHEN** a walked tree holds `node_modules` with Markdown files below it
- **THEN** the enumeration examines no entry below `node_modules`

### Requirement: An explicitly addressed path overrides the walk policy

A read, a `search` scope, or a directory listing that names one exact path MUST
reach that path. This holds when the walk policy excludes it. An enumeration
MUST apply the walk policy only to entries that it reaches by traversal. It
MUST NOT apply the policy to the path that a caller names.

#### Scenario: An explicitly named gitignored file is searched

- **WHEN** a scope is `/home/u/repo/dist/app.js` and `dist/` is gitignored
- **THEN** the tool searches that file

#### Scenario: An explicitly requested git directory is listed

- **WHEN** a read targets `/home/u/repo/.git/`
- **THEN** the listing shows the entries of that directory

#### Scenario: An explicitly named infrastructure tree is searched

- **WHEN** a scope is `machine://build/srv/app/.jj`
- **THEN** the walk enters that directory and searches its files
