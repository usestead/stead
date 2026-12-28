## MODIFIED Requirements

### Requirement: Native tools operate on absolute local regular files

The native `read`, `edit`, and `write` tools MUST accept absolute paths and equivalent `file:` locators. They MUST run each such call on the current Machine through its Machine daemon, with the OS authority of that Machine user. They MUST also accept `kb://` locators under the Knowledge locator requirement. `read` MUST also accept read-only skill locators under the Skill locator requirement and read-only web locators under the Web locator requirements.

When a Workspace is entered, the tools MUST also accept relative paths. They MUST resolve a relative path from the Workspace root with lexical path resolution like POSIX `path.posix.resolve`, and they MUST keep a trailing separator. The Machine daemon MUST receive exactly the projected absolute path, with that trailing separator. Projection MUST NOT resolve symbolic links. The OS follows symbolic links in the projected path as for any absolute path.

Here, a relative path does not start with `/`. It also has no `scheme:` prefix that the shared locator parser or the `file:` classifier knows. The classifier knows case-insensitive `scheme://` and `file:` forms. An unknown scheme MUST stay `invalid_path` and MUST NOT become a relative path. `..` can resolve outside the root. Without an entered Workspace, the tools MUST refuse a relative path with the existing `invalid_path` error.

The `file:` classifier MUST run before Workspace projection in native dispatch, so every valid `file:` locator is absolute and never resolves from the Workspace root. Scheme routing MUST occur before path resolution. `file:`, `kb://`, `skill://`, `http://`, and `https://` locators therefore stay under their own authority and never project from the Workspace root. A selector MUST stay with the path part and apply to the target that the path resolves to. The result of a Workspace-projected path MUST identify the canonical locator of the projected path.

A `file:` locator MUST accept `file://<authority><absolute-path>` and the RFC 8089 minimal form `file:<absolute-path>`. In these requirements, a `file:` locator means either form. One classifier MUST find a leading `file:` before other scheme parsing, and native dispatch and permission projection MUST both use it. A locator that starts with `file://` MUST always be the authority form.

The path of the minimal form MUST start with exactly one `/`. The classifier MUST compare `file` and `localhost` ASCII case-insensitively against the raw, undecoded text. In the `//` form, the authority is the text between `//` and the next `/`. The authority MUST be empty or `localhost`.

Authority validation MUST occur before the other refusals of the locator. A missing path after the authority MUST fail with `invalid_path`. An invalid `file:` locator MUST fail with `invalid_path` at dispatch, before any Machine contact. A valid `file:` locator then follows the absolute-path rules of this requirement.

Before the Machine operation, the classifier MUST decode each percent escape once to bytes. It MUST then decode the complete path strictly as UTF-8, without lexical `.` or `..` normalization. These MUST fail with `invalid_path` before filesystem access:

- a literal query, fragment, backslash, C0 control character, or DEL,
- a malformed or non-UTF-8 escape,
- a percent-encoded `/`, and a NUL.

A literal space, also a trailing space, MUST stay part of the POSIX path. A trailing selector after a valid `file:` locator MUST have the same meaning as after the decoded path. `%3A` MUST decode to `:` and then follow the selector rules for a path after the literal-path probe.

No escaped literal-colon form exists. `file:///C:/x` MUST mean `/C:/x`, and `file:///C|/x` MUST mean `/C|/x`, without drive handling. The tools MUST refuse `file://C:/x` and `file://C|/x` as other-host authorities. `file:///` MUST mean the POSIX root.

The scheme of the `path` argument MUST select the authority. No other argument or stored declaration field can select it. The API process MUST fetch a web locator through its own outbound HTTP, and the fetch MUST NOT need a Machine. `edit` MUST operate only on regular files. `write` MUST operate only on regular files and on a Chat locator, as `chat-messaging` specifies.

Both MUST reject an `http://` or `https://` locator with `invalid_path` before any request. `read` MUST operate on regular files and directories. The Web locator requirements govern a web locator instead of the entry kind. Every other entry kind MUST fail.

A `read` that misses a regular file MUST offer bounded sibling-name suggestions from its existing parent directory. This applies on every scheme that resolves a directory on a Machine or in an installation resource. The suggestions MUST be names only, from one bounded directory read and bounded scoring work on the error path, with no work on success. A miss on an absolute or Workspace-projected path MUST follow a symbolic-link parent exactly as the read itself follows links.

A web locator MUST NOT give sibling suggestions, because a failed web read has no directory to list. The tools MUST accept a trailing path separator on a directory path. A trailing separator on any other target MUST fail as `not_found`. In a web locator, a trailing separator MUST stay part of the URL, and the tool MUST NOT read it as a directory request.

Only the path can select a Machine. A model argument MUST NOT select a different owner, tenant, permission mode, or remote authority. The candidate resolver MUST advertise `edit` and `write` whenever they are offered, as `tool-calling` states. `read` MUST be eligible for advertisement whenever it is offered. When the current Machine is unreachable, an absolute path or a valid `file:` locator on it MUST fail closed with `machine_unavailable`.

It MUST NOT resolve through Knowledge, another Machine, or the worker process. A path operation MUST target the current Machine of its attempt. A `kb://` or web operation MUST NOT need a Machine. A successful `file:` result MUST report the canonical `machine://` locator of the decoded path, not the submitted URL.

#### Scenario: Coding file is read by absolute path

- **WHEN** the model calls `read` with an existing absolute regular-file path and the current Machine is `devl`
- **THEN** the `devl` Machine daemon reads that file with the OS authority of its user
- **AND** the result identifies `machine://devl/<path>` and does not invent a Knowledge Space binding

#### Scenario: Absolute path without accepted native authority fails closed

- **WHEN** the process has a configured Knowledge root, the current Machine `devl` is unreachable, and the model calls `read` with an absolute path
- **THEN** the tool returns `machine_unavailable`
- **AND** it does not resolve the path through the Knowledge root, another Machine, or the worker process

#### Scenario: Missing or non-regular target fails

- **WHEN** `read`, `edit`, or `write` targets a missing entry, or a device, socket, FIFO, or other special entry
- **THEN** the tool returns a bounded structured error
- **AND** it does not follow a different path or use another Machine

#### Scenario: A missed read suggests sibling names

- **WHEN** `read` targets a missing regular file, named without a trailing separator, whose parent directory exists, on any scheme that resolves a directory
- **THEN** the `not_found` result also lists at most five plausible entry names from that directory
- **AND** each listed entry is a bare name without any path
- **AND** a miss with no plausible sibling, a trailing separator, or scoring work past its bound returns the bare `not_found`
- **AND** `edit` and `write` never produce the suggestion list

#### Scenario: A missed read under a missing parent says so

- **WHEN** `read` targets a path whose parent directory does not exist
- **THEN** the `not_found` result states that the parent directory is missing
- **AND** no entry of any other directory is listed

#### Scenario: Mutation on a directory fails

- **WHEN** `edit` or `write` targets an existing directory
- **THEN** the tool returns the `not_regular_file` error
- **AND** it does not create, rename, or modify any entry

#### Scenario: Trailing separator on a file fails

- **WHEN** `read` targets an existing regular file with a trailing path separator
- **THEN** the tool returns `not_found`
- **AND** it does not read the file

#### Scenario: Physical path is bound to one executor

- **WHEN** a later attempt of a Run on another worker reads the same absolute path in the same unbound Chat
- **THEN** the path resolves on the same current Machine, `machines.default`
- **AND** it never resolves on the computer of that worker unless that computer is the current Machine

#### Scenario: A web locator is read without host authority

- **WHEN** the current Machine is unreachable, `read` is offered, and the model calls `read` with `https://example.test/guide`
- **THEN** the API process fetches the URL and returns the page content
- **AND** the read does not return `machine_unavailable` and uses no Machine, while an absolute path in the same Run returns `machine_unavailable`

#### Scenario: Mutation on a web locator fails before any request

- **WHEN** `edit` or `write` targets `https://example.test/guide`
- **THEN** the tool returns `invalid_path`
- **AND** no request is issued and no entry is created, renamed, or modified

#### Scenario: A failed web read suggests no siblings

- **WHEN** `read` targets `https://example.test/missing` and the server answers 404
- **THEN** the error names the status and lists no sibling names
- **AND** no directory is read to produce suggestions

#### Scenario: A file URL reads the host file

- **WHEN** the current Machine is the host Machine `devl`, the model calls `read` with `file:///tmp/guide.md`, and `/tmp/guide.md` is an existing regular file
- **THEN** the call and a call with `/tmp/guide.md` both use the `devl` Machine daemon and return the same file content and native read metadata
- **AND** the `path` of the file URL result is `machine://devl/tmp/guide.md`

#### Scenario: Localhost file authority is accepted

- **WHEN** the model calls `read` with `file://LOCALHOST/tmp/guide.md`
- **THEN** the tool reads `/tmp/guide.md` on the current Machine
- **AND** no other authority is contacted

#### Scenario: A file URL selector follows host selector rules

- **WHEN** the model calls `read` with `file:///tmp/guide.md:10-12`
- **THEN** the classifier decodes the file URL to `/tmp/guide.md` before native selector handling
- **AND** the result selects lines 10 through 12 with the same context, bounds, and range metadata as `/tmp/guide.md:10-12`

#### Scenario: A file URL mutation uses the host operation

- **WHEN** `edit` or `write` targets a valid `file:///tmp/guide.md` locator and the current Machine is the host Machine `devl`
- **THEN** the mutation runs through the `devl` Machine daemon with the same fencing, serialization, validation, and result semantics as the absolute path
- **AND** the result identifies `machine://devl/tmp/guide.md` rather than the submitted URL

#### Scenario: A remote file authority is refused before access

- **WHEN** `read`, `edit`, or `write` targets `file://other.example/tmp/guide.md`, `file://C:/x`, or `file://C|/x`
- **THEN** the tool returns `invalid_path` with `A file:// URL with a host other than localhost names another Machine. Use machine://<name>/<path> to reach a configured Machine.`
- **AND** it performs no filesystem probe, mutation, or network request

#### Scenario: Query or fragment on a file URL is refused

- **WHEN** `read`, `edit`, or `write` targets `file:///tmp/guide.md?version=1`, `file:///tmp/guide.md#section`, `file:///tmp/guide.md?`, or `file:///tmp/guide.md#`
- **THEN** the tool returns `invalid_path` before decoding or filesystem access
- **AND** it does not silently discard the query or fragment

#### Scenario: Encoded separator, NUL, or invalid UTF-8 is refused

- **WHEN** `read`, `edit`, or `write` targets a file URL that contains a percent-encoded `/`, NUL, or non-UTF-8 escape, such as `file:///tmp/a%2Fb`, `file:///tmp/a%00b`, or `file:///tmp/%FF`
- **THEN** the tool returns `invalid_path` before filesystem access
- **AND** it does not decode the spelling into a different path

#### Scenario: Unsafe literal file URL characters are refused

- **WHEN** a file URL contains a literal backslash, tab, line feed, carriage return, DEL, or another C0 control character
- **THEN** the tool returns `invalid_path` before decoding or filesystem access
- **AND** a literal trailing space stays accepted as part of the POSIX filename

#### Scenario: A file URL with no authority path is refused

- **WHEN** `read` targets `file://` or `file://localhost`
- **THEN** the tool returns `invalid_path`
- **AND** it does not read the root directory

#### Scenario: The file URL root is a directory

- **WHEN** `read` targets `file:///` and the current Machine is `devl`
- **THEN** the `devl` Machine daemon returns the root directory listing under the existing directory bounds
- **AND** the result identifies `machine://devl/`

#### Scenario: The minimal file URL form equals its host path

- **WHEN** the model calls `read` with `file:/tmp/guide.md`
- **THEN** it reads the same file and returns the same native metadata as `/tmp/guide.md`

#### Scenario: Workspace-relative local read resolves from the Workspace root

- **WHEN** the model reads `src/app.ts:2-4` with a Workspace entered at `machine://devl/work/project`
- **THEN** the `devl` Machine daemon reads `/work/project/src/app.ts` and applies selector `:2-4` to that file
- **AND** the result identifies `machine://devl/work/project/src/app.ts` as the path used

#### Scenario: Workspace-relative path may resolve outside the root

- **WHEN** the model reads `../shared/data.json` with a Workspace entered at `machine://devl/work/project`
- **THEN** the `devl` Machine daemon reads `/work/shared/data.json` when a registered root contains it
- **AND** the result identifies `machine://devl/work/shared/data.json` and the Workspace root is not a confinement boundary

#### Scenario: Workspace projection preserves a trailing separator

- **WHEN** the model reads `app.ts/` with a Workspace entered at `machine://devl/work/project`
- **THEN** lexical projection passes `/work/project/app.ts/` exactly to the `devl` Machine daemon
- **AND** the regular-file target returns `not_found` and is not read

#### Scenario: Unknown scheme is invalid

- **WHEN** the model calls `read` with `vault://notes/a.md` while a Workspace is entered
- **THEN** the tool returns `invalid_path`
- **AND** it does not treat the unknown-scheme value as a relative path or probe a file

#### Scenario: Relative local paths are refused without a Workspace

- **WHEN** no Workspace is entered and `read`, `edit`, or `write` receives a relative path
- **THEN** the tool returns the existing `invalid_path` error
- **AND** it does not read, create, or modify an entry

#### Scenario: A file alias ignores the entered Workspace root

- **WHEN** the model calls `read` with `file:///etc/passwd` while a Workspace is entered at `machine://devl/work/project`
- **THEN** the tool resolves `/etc/passwd` on `devl` as an absolute target
- **AND** it does not read `/work/project/etc/passwd`

#### Scenario: An invalid alias fails before executor availability

- **WHEN** the current Machine is unreachable and the model calls `read` with `file://other.example/x` or `file:///a?`
- **THEN** the tool returns `invalid_path`
- **AND** it does not contact a Machine and does not return `machine_unavailable`

#### Scenario: A file URL without an absolute path is invalid

- **WHEN** the model calls `read` with `file:x`
- **THEN** the tool returns `invalid_path`
- **AND** it does not treat `x` as a relative path or a filename

#### Scenario: POSIX drive syntax is an ordinary path

- **WHEN** the model calls `read` with `file:///C:/x` or `file:///C|/x` on a POSIX Machine
- **THEN** the target is `/C:/x` or `/C|/x`
- **AND** no Windows drive-letter interpretation is applied

#### Scenario: A decoded colon follows host selector rules

- **WHEN** the model calls `read` with `file:///tmp/notes%3A10-12`
- **THEN** `%3A` decodes to `:` and the literal-path probe runs on the current Machine before selector interpretation
- **AND** there is no escaped literal-colon spelling distinct from `/tmp/notes:10-12`

### Requirement: Chat locators route to the owner datastore before Machine resolution

Native `read` MUST accept `chat://`, `chat://<uuid>`, and `chat://<uuid>/<seq>` under `conversation-reads`. Native `write` MUST accept `chat://<uuid>` under `chat-messaging`. Stead MUST route a Chat locator before Workspace projection, and that route MUST need no Machine. The reader MUST accept the resource-specific selectors of `conversation-reads`. It MUST reject extra locator components before datastore access. Chat scheme registration MUST NOT enable prompt imports. `edit` MUST follow the structured refusal of `conversation-reads`.

#### Scenario: Chat reads need no Machine

- **WHEN** an admitted Chat read runs without a reachable current Machine
- **THEN** it reads the owner datastore, and it does not bind or contact a Machine

#### Scenario: Workspace does not alter Chat authority

- **WHEN** a bound Chat reads `chat://`
- **THEN** the result uses the trusted owner datastore, not a Workspace path

#### Scenario: A Chat write needs no Machine

- **WHEN** an admitted `write` on `chat://<uuid>` runs without a reachable current Machine
- **THEN** it sends the Chat-to-Chat message through the owner datastore and contacts no Machine

### Requirement: A write result carries no content

A successful `write` on a locator other than a Chat locator MUST store the mutated locator and the `created` or `replaced` marker. It MUST also store the line count of the written file as `lineCount`. A successful `write` on a Chat locator MUST store the canonical locator and the delivery of `chat-messaging`. A successful `write` MUST NOT store the written content or a diff. The owner UI MUST render the written content from the `content` argument of the call.

#### Scenario: A stored write is status only

- **WHEN** the model writes a 216-line file
- **THEN** the stored result carries `created: true` and `lineCount: 216`
- **AND** it carries no `content` and no `diff` key

#### Scenario: A stored Chat write holds its delivery

- **WHEN** the model writes to `chat://<uuid>`, and the message starts a Run
- **THEN** the stored result carries the canonical locator and the delivery `started`
- **AND** it carries no `content` key and no `created` marker
