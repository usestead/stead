## RENAMED Requirements

- FROM: `### Requirement: Grep scopes are admitted per scope and files per hit`
- TO: `### Requirement: Search scopes are admitted per scope and corpus items per passage`

- FROM: `### Requirement: Grep evaluates excluded directories against the read group`
- TO: `### Requirement: Search evaluates excluded directories against the read group`

## MODIFIED Requirements

### Requirement: Match submitted string values without serialization artifacts

After the evaluator validates the call schema, it MUST match the parsed argument values as submitted, except for the native Workspace and locator projections below. It MUST NOT match trusted context, inserted defaults, object keys, JSON serialization syntax, or non-string values converted to strings. The SDK validation adapter MUST keep the submitted values unchanged for admission, and the tool receives separately validated arguments with their defaults. A selected field MUST match only an own top-level string property.

An omitted or non-string field MUST NOT match, except for an omitted `bash.cwd` while a Workspace is entered. All-fields rejection MUST examine every submitted string value in nested objects and arrays separately, without concatenation. For a native path parameter, all-fields rejection MUST also examine the projected path and the canonical locator.

Native `read`, `edit`, and `write` `path` values, `enter_workspace` `path` values, and `bash` `cwd` values MUST project to a canonical `machine://` locator. An absolute path `p` projects to `machine://<name>p` on the current Machine. The projected path of every Machine value is its decoded absolute path without the scheme and the Machine name. This holds for a bare path, a `file:` locator, a `machine://` locator, and a `search` scope prefix. It also holds for each derived or stored value: a canonical root, a main clone, a copy source, a worktree directory, and the re-checked Workspace root. While a Workspace is entered, a relative path MUST first resolve from the canonical Workspace root. Resolution MUST be lexical like POSIX `path.posix.resolve`, it MUST keep a trailing separator, and `..` can leave the root.

For `read`, the evaluator MUST remove the split-off read selector from the
texts it matches, after resolution. The tool MUST keep the selector as the
window of the read, and MUST reach the resolved path. That path MUST keep its
trailing separator. Projection MUST NOT resolve symbolic links. The OS follows
symbolic links in the projected path as for any absolute path.

Here, a relative value does not start with `/`. It also has no `scheme:` prefix that the shared locator parser or the `file:` classifier knows. An unknown scheme MUST stay `invalid_path` and MUST NOT become a relative path. A `file:` locator is always absolute, and the classifier runs before Workspace projection. A reject clause MUST match the submitted value, the projected path, or the canonical locator, and any match refuses the call. A bare-path reject in a spelling other than `^/` thus keeps its effect on every Machine. An allow clause MUST match only the canonical locator.

The evaluator MUST evaluate a `bash` call that omits `cwd` while a Workspace is entered as if it submitted the canonical Workspace root as `cwd`. This is the one exception to the rule that inserted defaults are not matched. `kb://`, `skill://`, and web locators MUST stay unchanged by Workspace projection. The evaluator MUST match `bash.command` only as the submitted text.

Calls in the same model step as an `enter_workspace` or `exit_workspace` call MUST project with the Workspace root that was committed before that step. A binding change MUST take effect from the next model step. With no Workspace entered, a relative native file path MUST stay invalid. An omitted `bash.cwd` then keeps its existing default behavior, and the evaluator MUST NOT match it as a submitted field.

The per-attempt re-check of the Workspace binding is a third named exception. It evaluates the `enter_workspace` group with the stored canonical Workspace root as the `path` value, not a value that the model submitted. That evaluation MUST get an allow and MUST match no reject, or the binding becomes invalid.

The evaluator MUST decide a `read` call whose `path` is an `http://` or `https://` locator over two texts. The first is the submitted locator without its split-off read selector. The second is the locator that the shared native projection returns. That is the text that the request uses, without its read selector and fragment, with a normalized host, port, and encoding. A reject clause that matches either text MUST refuse the call, so no spelling can miss a reject.

The evaluator MUST decide the allow on the projected text, because an allow names the resource that the call reaches. The evaluator itself normalizes nothing. The projection is the parser of the `read` tool, so the matched text and the requested text cannot differ.

The evaluator MUST decide a native `read`, `edit`, or `write` call whose `path` is a valid `file:` or `machine://` locator over three texts. The first is the submitted locator. The second is the canonical `machine://` locator with its path decoded once. The third is the projected path. All three texts MUST keep their `.` and `..` segments.

For `read`, all three texts MUST lose a split-off read selector. For `edit` and `write`, all three texts MUST keep a suffix that looks like a selector, because a mutation takes its decoded path literally. The `file:` classifier MUST run before Workspace projection. The evaluator thus matches a valid `file:` locator as an absolute path on the current Machine in every case. A reject that matches any of the three texts MUST refuse the call. The evaluator MUST decide an allow on the canonical locator. An invalid `file:` locator MUST stay unchanged in projection. Permission admission or native locator validation MUST then refuse it, and the evaluator MUST NOT turn it into a filesystem path.

The evaluator MUST evaluate each derived locator of a web read against the `read` group as if the model submitted it. A derived locator is a redirect hop, an announced alternate, a suffix candidate, an `llms.txt` candidate, or an adapter request. A hop is a different resource, so it needs its own allow. A hop locator is the `Location` value, resolved against the URL of the redirecting request by the WHATWG URL parser and serialized as its `href`.

It is canonical in the same way:

- a lowercase host, and an internationalized host as punycode,
- no default port, and an empty path as `/`,
- path and query escapes normalized to a fixed point with unreserved characters decoded,
- no fragment.

The matched text is thus the URL of the next request. An adapter locator MUST be the canonical target that the adapter actually requests, never an operator secret or an unbounded raw template. The same evaluator and projection MUST decide a derived locator.

No trusted context and no relaxation carry over from the admitted call or an earlier derived locator. The evaluator MUST NOT remove a read selector from a derived locator, because a server or an adapter chose it. A hop that ends in `:5` is thus judged with that text.

The evaluator MUST also evaluate each address that a web request connects to against the `read` group as an address locator. An address locator is the requested locator with its host replaced by that address, as the native-file-tools address-admission requirement defines it. Only reject clauses MUST judge an address locator. A matching reject refuses that address. An evaluation that exceeds the inspection limit refuses it, as every exceeded bound rejects.

The evaluator MUST admit an address that no reject matches and no bound refuses, also when no allow clause matches it. The evaluator MUST never decide an allow on an address locator. An allow names a resource, and a domain allowlist names hosts, not their addresses. The same evaluator and projection as the source locator decide an address locator. An evaluation without a compiled policy admits no address.

Configuration validation MUST fail on known incompatible code-owned fields. An exact MCP rule can target a field that the admitted input declaration does not contain or cannot hold. The call MUST then fail closed with a safe policy diagnostic. Tool visibility MUST NOT change, and the evaluator MUST NOT drop the clause. This applies to allow and reject field clauses. The evaluator MUST NOT infer field semantics from arbitrary MCP names.

Canonical-path evaluation of an instruction import is a fourth named exception. When the canonical path of an import differs from its resolved path, the `read` group MUST evaluate the canonical path. The completion payload MUST record that decision as a derived `canonical` decision when the call settles. A rejection MUST deny that call and the import.

The silent pre-evaluation of a prompt or instruction import target before any probe MUST record no decision of its own. The audited `read` that follows records the call decision. In `bypass`, it MUST admit without evaluation, as every other evaluation does.

The `search` scope projection is a fifth named exception. Each evaluation of the `search` group MUST see `scopes` as one string: the projected literal prefix of one scope. A host scope prefix MUST project to its canonical locator on the current Machine. A `chat://` or `artifact://` scope MUST project to its text without a selector. A reject on `scopes` MUST also see the projected path of the prefix. While a Workspace is entered, the evaluator MUST evaluate an omitted `scopes` as the canonical Workspace root. All-fields rejection MUST also examine each projected prefix, so a reject that matches the submitted scope or its prefix refuses.

The per-item evaluation of a `search` call is a sixth named exception. The `read` group MUST evaluate each candidate corpus item with `path` set to its canonical locator under the `read` projection. The evaluator MUST NOT record these item decisions one by one.

#### Scenario: Nested string triggers all-fields reject

- **WHEN** a reject clause searches all fields for `PRIVATE_MARKER` and the call contains `{"items":[{"text":"PRIVATE_MARKER"}]}`
- **THEN** the call is rejected

#### Scenario: Property names are not matched values

- **WHEN** an all-fields reject searches for `PRIVATE_MARKER` and the only occurrence is an object key whose value is `false`
- **THEN** that reject does not match
- **AND** the remaining rules determine the decision

#### Scenario: One field does not authorize another by accident

- **WHEN** a write allow targets `path` with regex `^kb://SPACE/notes/`
- **AND** the content of a call mentions that prefix but its path is `/private/report.txt`
- **THEN** that allow does not match the call

#### Scenario: A missing optional field does not match

- **WHEN** a valid tool call omits a schema-declared optional string field that a rule targets, outside an entered Workspace
- **THEN** that rule does not match, even if schema parsing supplies a default

#### Scenario: Dynamic schema does not contain a configured field

- **WHEN** a configured reject names `url` but the admitted MCP tool declaration only defines `query`
- **THEN** the call is rejected with a policy-configuration diagnostic and the reject is not ignored

#### Scenario: A web locator is matched as submitted and as requested

- **WHEN** a `read` group allows `path` with regex `^https://docs\.example\.com/`
- **AND** a call submits `https://docs.example.com/guide:raw`
- **THEN** the allow matches and the call proceeds, because the submitted text is judged without its `:raw` selector
- **AND** a call that submits `https://DOCS.example.com/guide` also proceeds, because the allow is decided on the locator that the request uses
- **AND** a reject for that host refuses every spelling of it, `https://DOCS.example.com/guide` and `https://docs%2Eexample.com/guide` included
- **AND** a reject that matches the submitted or the requested text refuses the call

#### Scenario: A redirect hop is evaluated as a submitted locator

- **WHEN** an admitted read of `https://docs.example.com/start` gets a redirect to `http://docs.example.com/plain`
- **AND** the `read` group rejects `^http://`
- **THEN** the hop is decided as if the model submitted that URL
- **AND** the decision occurs before any request to the hop

#### Scenario: A hop does not inherit the call's admission

- **WHEN** the only allow of the `read` group is `^https://docs\.example\.com/` and the call is admitted by it
- **AND** the response redirects to `https://other.example/guide`
- **THEN** the hop matches no allow and is rejected
- **AND** the call ends without a request to the second host

#### Scenario: An address locator is judged by rejects only

- **WHEN** the only allow of a `read` group is `^https://docs\.example\.com/` and it rejects `^https?://10\.`
- **AND** `docs.example.com` resolves to `93.184.216.34`
- **THEN** the read is admitted although no allow matches `https://93.184.216.34/guide`
- **AND** when `docs.example.com` resolves to `10.0.0.5`, that address is refused and no connection opens

#### Scenario: Workspace-relative read path is matched after projection

- **WHEN** the entered Workspace root is `machine://devl/home/operator/project/subdirectory`, and the `read` group allows the call but rejects `path` with regex `(^|[/\\])\.ssh([/\\]|$|:)`
- **AND** `read` submits the relative path `../../.ssh/id_ed25519`
- **THEN** the permission value is `machine://devl/home/operator/.ssh/id_ed25519` and the call is rejected before the file is read
- **AND** the submitted relative spelling is not matched

#### Scenario: Omitted bash cwd is matched as the Workspace root

- **WHEN** the entered Workspace root is `machine://devl/home/operator/project`, and `bash` has a whole-tool allow with a reject for `cwd` with regex `^machine://devl/home/operator/project$`
- **AND** `bash` submits `git status` without a `cwd`
- **THEN** the permission value for `cwd` is `machine://devl/home/operator/project` and the call is rejected before execution

#### Scenario: Workspace projection does not change bash command matching

- **WHEN** a Workspace is entered and `bash` has a whole-tool allow with a reject for `command` with regex `^git push$`
- **AND** `bash` submits `git push` with a relative `cwd`
- **THEN** the `command` reject matches the submitted command text and the call is rejected
- **AND** only `cwd`, not `command`, is projected from the Workspace root

#### Scenario: Workspace projection preserves a trailing separator

- **WHEN** a Workspace with root `machine://devl/work/project` is entered and `read` submits `app.ts/`
- **THEN** the permission value is exactly `machine://devl/work/project/app.ts/` and the tool receives `/work/project/app.ts/` on `devl`
- **AND** the call follows absolute-path semantics and returns `not_found` for a regular-file target

#### Scenario: Unknown Workspace path scheme remains invalid

- **WHEN** a Workspace is entered and `read` submits `vault://notes/a.md`
- **THEN** the call returns `invalid_path`
- **AND** it is not projected as a relative path or sent to a Machine

#### Scenario: Same-step calls use the root committed before the step

- **WHEN** `machine://devl/work/old` is committed before a model step that calls `enter_workspace` for `/work/new` and `read` for `f`
- **THEN** the permission value of that `read` is `machine://devl/work/old/f`, and the tool reads `/work/old/f`
- **AND** the `/work/new` binding applies to projections from the next model step

#### Scenario: Workspace re-check matches the stored canonical root

- **WHEN** an attempt re-checks a bound Workspace before it resolves its sources
- **THEN** the `enter_workspace` permission group evaluates the stored canonical root as the `path` value
- **AND** that value must get an allow and match no reject for the binding to stay

#### Scenario: A minimal-form alias is matched as an absolute path in a Workspace

- **WHEN** a Workspace is entered at `machine://devl/work/project`, a `read` group rejects `^machine://[^/]+/etc/`, and the model submits `file:/etc/%70asswd`
- **THEN** the classifier runs before Workspace projection, the permission value is `machine://devl/etc/passwd`, and the call is rejected before the read
- **AND** an allow for `^machine://devl/work/project/` does not admit the locator

#### Scenario: A host-path reject catches a percent-encoded file alias

- **WHEN** a `read` group rejects `path` with regex `^machine://[^/]+/etc/` and the model submits `file:///etc/%70asswd`
- **THEN** the submitted text is examined first, and the projected `machine://devl/etc/passwd` matches the reject
- **AND** the native read is refused before filesystem access

#### Scenario: A host-path allow admits a file alias

- **WHEN** the current Machine is `devl`, a `read` group allows `path` with regex `^machine://devl/srv/docs(?:/|$)`, and the model submits `file:///srv/docs/guide.md`
- **THEN** the projection `machine://devl/srv/docs/guide.md` matches and the call is admitted
- **AND** the `devl` Machine daemon reads `/srv/docs/guide.md` and contacts no URL authority

#### Scenario: A submitted file spelling can be rejected independently

- **WHEN** a `read` group rejects `path` with regex `^file://` and the model submits `file:///srv/docs/guide.md`
- **THEN** the call is rejected on the submitted text
- **AND** an equivalent `/srv/docs/guide.md` call is not rejected by that clause

#### Scenario: A policy allow does not grant a remote file authority

- **WHEN** the only allow of a `read` group is `^file://` and the model submits `file://other.example/srv/docs/guide.md`
- **THEN** the projection returns the invalid locator unchanged, both texts match the allow, and permission admits the call
- **AND** native validation still returns `invalid_path` before filesystem access or network activity

#### Scenario: A file-form allow does not admit a valid alias

- **WHEN** the only allow of a `read` group is `^file:///srv/docs/` and the model submits `file:///srv/docs/guide.md`
- **THEN** the submitted text matches, but the projected `machine://devl/srv/docs/guide.md` matches no allow
- **AND** the call is rejected as `no_allow` with `permission_denied`
- **AND** an allow written as `^machine://devl/srv/docs/` is the form that admits the locator

#### Scenario: An invalid alias remains unchanged for permission matching

- **WHEN** the only allow of a `read` group is `^machine://devl/srv/docs/` and the model submits `file:///srv/docs/guide.md?`
- **THEN** projection returns the submitted text unchanged, and the call is rejected as `no_allow` with `permission_denied` before native validation
- **AND** under a whole-tool allow, the same submitted locator reaches native validation and returns `invalid_path`

#### Scenario: An adapter request earns independent admission

- **WHEN** an allow `^https://github\.com/` admits a source URL but the GitHub adapter derives `https://api.github.com/repos/o/r/readme`
- **AND** the `read` group has no allow for `api.github.com`
- **THEN** the adapter request is rejected before I/O
- **AND** the source read can fall through, and the source allow does not count as API authority

#### Scenario: A rewrite target is decided as its derived locator

- **WHEN** an enabled rewrite turns an admitted x.com source into `https://x.pcstyle.dev/jack/status/20`
- **THEN** policy decides the canonical target before its request
- **AND** a reject for that target prevents the request and keeps generic source fallthrough available

#### Scenario: A canonical-path rejection denies an instruction import

- **WHEN** the canonical path of an instruction import differs from its resolved path, and the resolved path is allowed
- **AND** the `read` group rejects the canonical path
- **THEN** the rejection is recorded as a derived `canonical` decision on the first page read call of the import
- **AND** the call is denied with `requested` and `completed` events but no `started` event, and the import is denied

#### Scenario: A rejected import target records one decision

- **WHEN** the silent pre-evaluation rejects a prompt or instruction import target
- **THEN** exactly one decision is recorded, the decision of the audited `read`
- **AND** the silent pre-evaluation records no decision of its own

#### Scenario: A search scope is evaluated as its projected prefix

- **WHEN** the `search` group allows `field: "scopes"` with `literal: "machine://devl/work/project/src/"`, the current Machine is `devl`, and a call submits the scope `/work/project/src/**/*.ts`
- **THEN** the `search` group is evaluated with `scopes` set to `machine://devl/work/project/src/`
- **AND** the call is allowed

#### Scenario: Each search candidate item is evaluated as a read locator

- **WHEN** the `search` group allows the call and the `read` group rejects `path` with regex `(^|/)\.env$`
- **AND** the walk meets the file `machine://devl/work/project/.env`
- **THEN** the file contributes no passage
- **AND** `tool.requested` records the call decision only, and the completion audit counts that file as refused

### Requirement: A path rule anchored at a bare root fails startup

A regex clause on a path parameter MUST NOT start with `^/`. The path parameters are `read`, `edit`, and `write` `path`, `search` `scopes`, `enter_workspace` `path`, and `bash` `cwd`. Startup MUST fail and name the group, the list, and the clause index of such a clause, for an allow or a reject. The operator rewrites such a rule once in canonical form. A literal clause stays a substring match. A reject in another spelling, such as `^\/etc\/`, loads and keeps its effect, because rejects also see the projected path.

#### Scenario: A bare root regex fails startup

- **WHEN** the `read` group allows `path` with regex `^/srv/docs/`
- **THEN** startup fails and names the `read` allow clause
- **AND** no Run starts under that configuration

#### Scenario: A rule for every Machine is written once

- **WHEN** the `read` group rejects `path` with regex `^machine://[^/]+/opt/secret(/|$)` and the model reads `/opt/secret/key` with the current Machine `devl`
- **THEN** the call is refused
- **AND** a read of `machine://gpu/opt/secret/key` is also refused

#### Scenario: A literal path clause still matches a canonical locator

- **WHEN** the `read` group rejects `path` with literal `/opt/secret/` and the model reads `/opt/secret/key` on the current Machine `devl`
- **THEN** the literal matches `machine://devl/opt/secret/key` and the call is refused

#### Scenario: A reject in another bare spelling still refuses

- **WHEN** the `read` group rejects `path` with regex `^\/etc\/` and the model reads `/etc/passwd` on the current Machine `devl`
- **THEN** the reject matches the projected path `/etc/passwd` and the call is refused

#### Scenario: A file or Machine spelling does not miss a bare reject

- **WHEN** the `read` group rejects `path` with regex `^\/etc\/` and the model reads `file:///etc/passwd` or `machine://devl/etc/passwd`
- **THEN** the reject matches the projected path `/etc/passwd` and each call is refused

#### Scenario: A search scope does not miss a bare reject

- **WHEN** the `search` group rejects `scopes` with regex `^\/etc\/` and a scope is `machine://devl/etc/**`
- **THEN** the reject matches the projected prefix `/etc/` and the call is refused

#### Scenario: An all-fields reject sees the projected path

- **WHEN** an all-fields `read` reject matches `^/home/u/\.ssh/` and the model reads `.ssh/id_rsa` in a Workspace at `machine://devl/home/u`
- **THEN** the reject matches the projected path `/home/u/.ssh/id_rsa` and the call is refused

#### Scenario: An all-fields reject sees the submitted relative spelling

- **WHEN** an all-fields `read` reject matches `\.\./` and the model reads `../notes.md` in a Workspace at `machine://devl/home/u/project`
- **THEN** the reject matches the submitted text and the call is refused

### Requirement: Recommended portable policy with explicit replacement

When `tools.permissions` is absent, the system MUST create no groups and reject every call. No fallback policy exists. The example MUST document nine groups. They are `bash`, `read`, `edit`, `write`, `search`, `wait`, `stop`, `enter_workspace`, and `exit_workspace`. Every group except `enter_workspace` MUST have a whole-tool allow. The example MUST retain the B1-B8, F1-F4, E1-E3, W1-W2, F5a-F5f, F6, and F7 rejects below.

The `enter_workspace` group MUST instead use an operator-edited field allow on `path`, such as `{ "field": "path", "regex": "^machine://[^/]+/home/operator/projects/[^/]+/?$" }`. Its allow is not a whole-tool allow. It MUST contain the F1-F3 and E1-E3 path rejects against its `path` field and no other recommended rejects. Every directory that this field allow admits is trusted to run code and read secrets of its Machine through its Workspace MCP configuration.

The `edit` and `write` groups MUST contain the W1-W2 path rejects against their `path` fields. The W1 and W2 rejects match text only: aliases in the repository, such as symbolic links, can go around them, and no Machine-level guard exists. F4, F5a-F5f, F6, and F7 MUST stay `read` rejects and MUST NOT apply to `enter_workspace`. The `exit_workspace` group MUST have a whole-tool allow and no recommended rejects.

Future code-owned tools and all MCP tools MUST get no implicit group. An explicitly supplied permission map MUST be the complete effective policy. A group that the map omits MUST reject its calls, and `{}` MUST reject all calls. Operator policy can remove any recommended reject. The system MUST NOT add a mandatory policy tier or an implicit merge.

The example and the shipped web-read operator runbook MUST also document the domain-restricted alternative for `read`. That alternative replaces the whole-tool allow of the group with field allows for `^machine://`, `^kb://`, `^skill://`, `^media://`, and `^https://docs\.example\.com/`, and it admits only those authorities. The runbook MUST state these facts:

- Such a clause matches the canonical locator text, not the address that the host resolves to. The canonical text has a lowercase punycode host, no default port, no root dot, a percent-encoded path with unreserved characters decoded, and no read selector.
- Reject clauses also see each resolved address as an address locator, and allows never do.
- A noncanonical submitted spelling becomes that text before the allow is decided. A reject refuses the call when it matches the submitted spelling or the normalized one.
- A read selector leaves the matched text on every source before admission. A clause written against a selector spelling such as `:raw:` thus matches no read.
- The `:` alternative in the F1-F4 path terminators stays necessary. F1-F3 also guard `edit`, `write`, and `enter_workspace`, where nothing is removed. A literal name with a colon outside the grammar, such as `/home/u/.ssh:old`, keeps its suffix in the matched text of a `read`.

The table below is the authoritative recommended reject list, shipped in the example. Regex cells contain engine input, not JSON string escapes. The example stores these spellings directly, ready to compile. Operators copy them, and configuration interpolation still applies to values that operators write. Operator JSON examples must escape backslashes and opening interpolation braces.

| ID  | Tool / field                                                   | Matcher | Value                                                                                                                                                           |
| --- | -------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | `bash.command`                                                 | regex   | `(^\|[^A-Za-z0-9_])(sudo\|shutdown\|reboot\|halt\|poweroff\|mkfs([.][A-Za-z0-9_-]+)?)(\s\|$)`                                                                   |
| B2  | `bash.command`                                                 | regex   | `\brm\s+-(rf\|fr)\s+['"]?(/\*?\|~(\*\|/\*?)?\|\$HOME(/\*?)?\|\$\{HOME\}(/\*?)?)['"]?($\|[\s;&\|])`                                                              |
| B3  | `bash.command`                                                 | regex   | `\bdd\s+[^\r\n;&\|]*\bof=/dev/`                                                                                                                                 |
| B4  | `bash.command`                                                 | literal | `diskutil erase`                                                                                                                                                |
| B5  | `bash.command`                                                 | literal | `diskutil apfs delete`                                                                                                                                          |
| B6  | `bash.command`                                                 | literal | `git reset --hard`                                                                                                                                              |
| B7  | `bash.command`                                                 | literal | `chmod -R 777`                                                                                                                                                  |
| B8  | `bash.command`                                                 | regex   | `\b(curl\|wget)\s+[^\r\n;\|]*\x7c\s*(ba\|z\|da\|k)?sh(\s\|$)`                                                                                                   |
| F1  | `read.path`, `edit.path`, `write.path`, `enter_workspace.path` | regex   | `(^\|[/\\])(\.ssh\|\.aws\|\.azure\|\.gnupg\|\.kube)([/\\]\|$\|:)`                                                                                               |
| F2  | `read.path`, `edit.path`, `write.path`, `enter_workspace.path` | regex   | `(^\|[/\\])(\.git-credentials\|\.npmrc\|\.pypirc)([/\\]\|$\|:)`                                                                                                 |
| F3  | `read.path`, `edit.path`, `write.path`, `enter_workspace.path` | regex   | `(^\|[/\\])(\.docker[/\\]config\.json\|\.gem[/\\]credentials\|\.config[/\\]gh)([/\\]\|$\|:)`                                                                    |
| E1  | `enter_workspace.path`                                         | regex   | `(^\|[/\\])node_modules([/\\]\|$)`                                                                                                                              |
| E2  | `enter_workspace.path`                                         | regex   | `^machine://[^/]+/(tmp\|var/tmp)(/\|$)`                                                                                                                         |
| E3  | `enter_workspace.path`                                         | regex   | `(^\|[/\\])Downloads([/\\]\|$)`                                                                                                                                 |
| F4  | `read.path`                                                    | regex   | `(^\|[/\\])\.env($\|:\|\.(local\|development\|production\|staging\|test)(\.local)?($\|:))`                                                                      |
| W1  | `edit.path`, `write.path`                                      | regex   | `(?i)(^\|[/\\])\.mcp\.json$`                                                                                                                                    |
| W2  | `edit.path`, `write.path`                                      | regex   | `(?i)(^\|[/\\])\.(stead\|agents\|claude)[/\\]`                                                                                                                  |
| F5a | `read.path`                                                    | regex   | `^http://(?:[1-9]\|1[1-9]\|[2-9]\d\|10[1-9]\|11\d\|12[0-689]\|1[3-5]\d\|16[0-8]\|17[013-9]\|18\d\|19[013-9]\|2[0-4]\d\|25[0-5])\.\d{1,3}\.\d{1,3}\.\d{1,3}[:/]` |
| F5b | `read.path`                                                    | regex   | `^http://100\.(?:\d\|[1-5]\d\|6[0-3]\|12[89]\|1[3-9]\d\|2\d\d)\.\d{1,3}\.\d{1,3}[:/]`                                                                           |
| F5c | `read.path`                                                    | regex   | `^http://169\.(?:\d\|[1-9]\d\|1\d\d\|2[0-4]\d\|25[0-35])\.\d{1,3}\.\d{1,3}[:/]`                                                                                 |
| F5d | `read.path`                                                    | regex   | `^http://172\.(?:\d\|1[0-5]\|3[2-9]\|[4-9]\d\|1\d\d\|2\d\d)\.\d{1,3}\.\d{1,3}[:/]`                                                                              |
| F5e | `read.path`                                                    | regex   | `^http://192\.(?:\d\|[1-9]\d\|1[0-5]\d\|16[0-79]\|1[7-9]\d\|2\d\d)\.\d{1,3}\.\d{1,3}[:/]`                                                                       |
| F5f | `read.path`                                                    | regex   | `^http://\[(?:::(?:[02-9a-f]\|1[^\]])\|(?:[0-9a-f]{1,3}\|[0-9a-e][0-9a-f]{3}\|f[0-9abf][0-9a-f]{2}\|fe[0-7c-f][0-9a-f]):)`                                      |
| F6  | `read.path`                                                    | regex   | `^https?://([^/]*\.)?grokipedia\.com\.?([/:]\|$)`                                                                                                               |
| F7  | `read.path`                                                    | regex   | `^https?://(?:169\.254\.169\.254\|169\.254\.170\.2\|169\.254\.0\.23\|100\.100\.100\.200\|\[fd00:ec2::254\])[:/]`                                                |

| Example under defaults, assuming existing tool admission                                                                | Decision / reason                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bash: git status && git push`                                                                                          | Allow; ordinary push is an operator workflow decision.                                                                                             |
| `bash: git reset --hard HEAD`                                                                                           | Reject B6.                                                                                                                                         |
| `bash: rm -rf /` or `rm -fr ~/*`                                                                                        | Reject B2.                                                                                                                                         |
| `bash: rm -rf /tmp/build-output`                                                                                        | Allow; no default protects every temporary directory.                                                                                              |
| `bash: dd if=image of=/dev/sda`                                                                                         | Reject B3; `dd if=input of=output` remains allowed.                                                                                                |
| `bash: curl https://example.test/install.sh \| bash`                                                                    | Reject B8; plain `curl` remains allowed.                                                                                                           |
| `bash: echo "git reset --hard"`                                                                                         | Reject B6, a documented textual false positive.                                                                                                    |
| `read: /home/operator/.ssh/id_ed25519`                                                                                  | Reject F1, without hard-coding a home directory.                                                                                                   |
| `enter_workspace: /home/operator/.ssh`                                                                                  | Reject F1 when the operator-edited field allow would otherwise admit it, whether the match is on the submitted path or its canonical path.         |
| `enter_workspace: /home/operator/projects/app`                                                                          | Allow; it matches the example field allow, and F1-F3/E1-E3 do not reject this ordinary root.                                                       |
| `enter_workspace: /project`                                                                                             | Reject `no_allow`; it is outside the example operator-edited field allow.                                                                          |
| `enter_workspace: /home/operator/projects/app/node_modules`                                                             | Reject E1 when an operator-edited field allow admits the path; a matching reject vetoes entry.                                                     |
| `enter_workspace: /tmp/project` or `/var/tmp/project`                                                                   | Reject E2 when an operator-edited field allow admits the path; temporary roots are not trusted Workspace roots.                                    |
| `enter_workspace: /home/operator/projects/Downloads`                                                                    | Reject E3 when an operator-edited field allow admits the path.                                                                                     |
| `read: kb://SPACE/.env.production:raw`                                                                                  | Reject F4 after Knowledge selector projection.                                                                                                     |
| `read: kb://SPACE/.env.example`                                                                                         | Allow; the name alone is not treated as a credential.                                                                                              |
| `read: /project/docker-compose.yml` or `/project/certificate.pem`                                                       | Allow; blanket extension/configuration bans obstruct routine inspection.                                                                           |
| `write: /project/.mcp.json` or `/project/.stead/skills/x/SKILL.md`                                                      | Reject W1 or W2 when the submitted text matches; an in-repository alias can bypass these text-only rejects because no executor-level guard exists. |
| A newly discovered MCP tool, even in an allowed namespace                                                               | Reject until an explicit permission group is supplied.                                                                                             |
| `read: http://example.test/page` resolving to `93.184.216.34`                                                           | Reject F5a on the address locator; cleartext to a public address is refused.                                                                       |
| `read: http://93.184.216.34/page`                                                                                       | Reject F5a before any connection; an IP-literal host is its own address.                                                                           |
| `read: http://localhost:3000/`, or `http://nas.lan/` resolving to `10.0.0.5`                                            | Allow; cleartext to loopback and internal ranges stays open.                                                                                       |
| `read: http://169.254.169.254/latest/meta-data/`, `http://100.100.100.200/latest/meta-data/`, or their `https://` forms | Reject F7, which covers the well-known metadata and credential endpoints inside ranges F5a–F5f leave open.                                         |
| `read: https://grokipedia.com/page` or `https://grokipedia.com./page`                                                   | Reject F6; subdomains and a trailing dot are covered.                                                                                              |
| `read: https://g%72okipedia.com/page` or `HTTPS://Grokipedia.com/page`                                                  | Rejected by F6, which matches the normalized text; no request.                                                                                     |
| `read: https://docs.example.com/guide`                                                                                  | Allow; the recommended `read` group stays whole-tool, so HTTPS remains open.                                                                       |

F5a-F5f MUST together match exactly the cleartext locators whose host is one of these:

- an IPv4 address outside `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, and `192.168.0.0/16`,
- a bracketed IPv6 address outside `::`, `::1`, `fc00::/7`, and `fe80::/10`.

They MUST match no hostname text, so the addresses that its host resolves to decide a cleartext read. The example matrix above MUST cover the recommended rules, with rejection cases and routine-work cases, and it MUST match the shipped example. The documentation MUST NOT describe native path rejects as `bash` confinement, search-result filtering, directory-listing filtering, or a policy on hidden backing paths.

#### Scenario: Omitted permissions reject every call

- **WHEN** `tools.permissions` is omitted
- **THEN** no permission group exists, so every call is rejected
- **AND** the evaluator rejects a requested call as `no_allow`

#### Scenario: Operator map is the complete policy

- **WHEN** the operator supplies only a `bash` group with `allow: true`
- **THEN** recommended Bash rejects are not inherited
- **AND** other tools receive no allow even when they are offered

#### Scenario: Ordinary cleanup and credential reads differ

- **WHEN** the recommended example policy and otherwise admitted native tools are in force and Bash submits `rm -rf /tmp/build-output`
- **THEN** it is allowed
- **WHEN** read submits `/home/operator/.ssh/id_ed25519`
- **THEN** it is rejected without resolving a backing path

#### Scenario: A domain allowlist rejects every other authority

- **WHEN** a `read` group's only allow is `{ "field": "path", "regex": "^https://docs\\.example\\.com/" }`
- **THEN** reading `https://docs.example.com/guide` is admitted
- **AND** reading `https://other.example/guide`, `/etc/hosts`, or `kb://SPACE/notes/a.md` is each rejected as `no_allow` without a fetch or file open

#### Scenario: Cleartext stays open to internal addresses only

- **WHEN** the recommended example policy is in force and read submits `http://localhost:3000/`, `http://nas.lan/` resolving to `10.0.0.5`, or a tailnet host resolving to `100.100.1.2`
- **THEN** each is fetched
- **WHEN** read submits `http://example.com/` resolving to `93.184.216.34`
- **THEN** it is rejected with no connection
- **AND** a cleartext host resolving to a public IPv6 address and to `10.0.0.5` is fetched over `10.0.0.5`

#### Scenario: Recommended entry policy rejects protected paths

- **WHEN** the recommended policy is in force with its operator-edited `enter_workspace.path` allow admitting `/home/operator/.ssh`, `/home/operator/.ssh` is a directory, and `enter_workspace` submits `/home/operator/.ssh`
- **THEN** F1 rejects the call
- **AND** no Workspace binding is established

#### Scenario: Recommended write policy rejects Workspace control paths

- **WHEN** the recommended example policy is in force and `write` submits `/project/.mcp.json` or `/project/.stead/skills/x/SKILL.md`
- **THEN** W1 or W2 rejects each call
- **AND** no file is created or modified

#### Scenario: Recommended entry policy rejects risky roots

- **WHEN** the operator-edited `enter_workspace.path` allow admits `/home/operator/projects/app/node_modules`, `/tmp/project`, and `/home/operator/projects/Downloads`, and the recommended policy is in force
- **THEN** E1, E2, and E3 reject the respective calls
- **AND** no Workspace binding is established for any of them

#### Scenario: Recommended entry field allow names trusted roots

- **WHEN** the recommended policy uses the example `enter_workspace.path` field allow and `enter_workspace` submits `/home/operator/projects/app`
- **THEN** the call is allowed when the directory exists and no canonical-path reject matches
- **AND** the admitted directory is trusted to run code and read host secrets through its Workspace MCP configuration

#### Scenario: Workspace control rejects do not resolve aliases

- **WHEN** `write` submits an in-repository symlink alias whose target is `.mcp.json` or a path beneath `.stead`, `.agents`, or `.claude`
- **THEN** the W1 or W2 text reject can miss the submitted alias
- **AND** no executor-level guard rejects the alias, so the remaining policy rules determine the decision

#### Scenario: The domain-restricted read alternative admits owner media

- **WHEN** a `read` group's allows are `^machine://`, `^kb://`, `^skill://`, `^media://`, and
  `^https://docs\.example\.com/`, and read submits `media://<id>` of an image the Run owner holds
- **THEN** the call is admitted and returns the image result
- **AND** reading `https://other.example/guide` is still rejected as `no_allow` without a fetch
- **WHEN** the group's only allow is `^https://docs\.example\.com/` and read submits the same
  `media://<id>`
- **THEN** the call is rejected as `no_allow` before any media lookup

### Requirement: Search scopes are admitted per scope and corpus items per passage

The system MUST evaluate a `search` call against the `search` group once per
submitted scope, in scope order, before any adapter work. Each
evaluation uses the `search` scope projection of `Match submitted string values
without serialization artifacts`, which the `search-tool` capability defines. A
field clause on `scopes` MUST match the projected prefix. A `chat://` or
`artifact://` scope MUST project to its scope text without a selector.

Configuration validation MUST accept `scopes` as a declared field of the
`search` group. Its schema is an array of strings, and each evaluation
substitutes one string. It is the only array-valued field that a clause can
name. An omitted `scopes` while a Workspace is entered uses the omitted-scope
exception of that requirement. The system MUST then evaluate the canonical
Workspace root as the one scope.

All-fields rejection MUST traverse `patterns`, each submitted scope, and each
projected prefix, as that requirement defines. A reject written
against a glob suffix or a pattern then still refuses. The call decision MUST
be the first rejection in scope order, or the allow of the last scope when
every scope is allowed. The system MUST record only that call decision on
`tool.requested`.

The per-item evaluation is the sixth named exception of that requirement. The
system MUST evaluate each candidate corpus item against the `read` group. Its `path`
is the canonical locator of the item under the `read` projection of this
capability.
The system MUST NOT record these item decisions one by one. The completion
audit MUST carry the count of items the `read` group refused. The tool result
MUST NOT carry it. A bypassed Run MUST record one bypass decision for the call
and no item decision.

#### Scenario: All-fields reject sees the pattern

- **WHEN** the `search` group has `reject: [{ allFields: true, regex: "BEGIN RSA" }]` and a pattern is `BEGIN RSA`
- **THEN** the call is refused
- **AND** no scope is searched

#### Scenario: All-fields reject sees the glob suffix

- **WHEN** the `search` group rejects `literal: ".env"` across all fields and a scope is `/repo/**/.env`
- **THEN** the call is refused

#### Scenario: File refusals are counted, not listed

- **WHEN** the `read` group refuses 40 files beneath an admitted scope
- **THEN** `tool.requested` carries one allow decision for the call
- **AND** the completion audit reports 40 refused files and the result reports none

#### Scenario: A scopes clause passes configuration validation

- **WHEN** `tools.permissions.search.allow` holds `{ field: "scopes", literal: "/home/u/" }`
- **THEN** worker boot succeeds

#### Scenario: An omitted scopes is evaluated as the Workspace root

- **WHEN** the Chat entered `/home/u/repo` and the model submits `search` without `scopes`
- **THEN** the `search` group is evaluated once with `scopes` set to `/home/u/repo/`

### Requirement: Search evaluates excluded directories against the read group

The sixth named exception also covers each directory that a pattern search walk
excludes by an ignore rule. The system MUST evaluate the `read` group on that
directory locator as written and with a final separator. The system MUST NOT
record these decisions one by one. They MUST NOT count toward the refused-file
count of the completion audit. A `bypass` attempt MUST evaluate no such
directory. A directory the fixed set names is not such a directory, so the
exception covers it nowhere and no result names it.

#### Scenario: Directory decisions are not recorded

- **WHEN** a search walk excludes 12 directories and the `read` group refuses 2 of them
- **THEN** `tool.requested` carries one decision for the call
- **AND** the completion audit counts no refused file for those directories

#### Scenario: A bypassed Run names every excluded directory

- **WHEN** a `bypass` attempt runs a search walk that excludes `/home/u/repo/vendor`
- **THEN** the system evaluates no `read` group for that directory
- **AND** `ignored.locators` holds `/home/u/repo/vendor`

#### Scenario: A bypassed Run names no fixed-set directory

- **WHEN** a `bypass` attempt runs a search walk whose `.gitignore` also names `node_modules/`
- **THEN** the system evaluates no `read` group for that directory
- **AND** `ignored.locators` holds no locator below the fixed set

### Requirement: A read-only attempt admits only reads and plain Workspace transitions

A `read-only` attempt MUST admit a tool call only in three cases. The tool has the `read_only` classification. The call is an `exit_workspace` call. The call is an `enter_workspace` call without a `worktree` argument. The attempt MUST reject every other call. This rule applies to each MCP call. An admitted call MUST then obtain a decision from the operator policy as in `default`.

#### Scenario: Write and execution tools are rejected

- **WHEN** a `read-only` attempt calls `bash`, `edit`, or `write`, and the operator policy allows each call
- **THEN** each call gets `permission_denied` with reason `permission_mode_read_only` and does not start

#### Scenario: An MCP tool is rejected

- **WHEN** a `read-only` attempt calls an offered MCP tool, and the operator policy allows it
- **THEN** the call gets `permission_denied` with reason `permission_mode_read_only` and does not start

#### Scenario: A read tool still needs the policy

- **WHEN** a `read-only` attempt calls `search`, and the `search` group of the operator policy has no allow
- **THEN** the call gets `permission_denied` with reason `no_allow`

#### Scenario: A read call that the policy allows executes

- **WHEN** a `read-only` attempt calls `read` for a path that the `read` group allows
- **THEN** the call executes and records `allow` with reason `matched_allow`

#### Scenario: Workspace exit is admitted

- **WHEN** a `read-only` attempt of a bound Chat calls `exit_workspace`, and the `exit_workspace` group allows the call
- **THEN** the system clears the binding

#### Scenario: Plain Workspace entry is admitted

- **WHEN** a `read-only` attempt calls `enter_workspace` for a directory that exists, without `worktree`, and the operator policy allows both paths
- **THEN** the system binds the Workspace
