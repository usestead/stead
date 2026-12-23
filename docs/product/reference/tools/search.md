---
spec:
  - search-tool
  - chat-search
summary: "Search content across host paths, Machines, Knowledge Spaces, skills, Chats, and artifacts"
read_when:
  - you need to search one or more content scopes
  - you need to interpret corpus items, passages, or scope outcomes
configured_by:
  - ../../operator/native-files.md
  - ../../operator/knowledge.md
  - ../../operator/skills.md
  - ../../operator/conversation-recall.md
---

# search

## Purpose

`search` searches content in one or more scopes. Pattern search matches literal
text or RE2 patterns. It returns corpus items with passages and reports an
outcome for each scope. Search changes nothing and records no native attempt.

## Arguments

| Argument     | Meaning                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `patterns`   | One to eight patterns, each 1 to 512 UTF-8 bytes. Exactly one pattern or query mode is required.                                |
| `query`      | A natural-language query from 1 to 1,000 UTF-16 code units. It requires explicit scopes and a scope that supports query search. |
| `scopes`     | One to sixteen scopes. A pattern search without scopes uses the entered Workspace root.                                         |
| `literal`    | Match patterns as text instead of RE2 expressions. Default `false`.                                                             |
| `ignoreCase` | Ignore letter case in pattern search. Default `false`.                                                                          |
| `limit`      | The inline result bound, from 1 to 20 items. Default 20.                                                                        |
| `objective`  | An optional statement, 1 to 2,000 UTF-16 code units, that can order pattern results. It changes no match.                       |

A call must contain exactly one of `patterns` and `query`. Query search does
not accept `literal`, `ignoreCase`, or `objective`; the query is its ranking
key. Chat scopes support query search; host, Machine, Knowledge, and skill
scopes do not.

RE2 patterns use a linear-time engine. A refused pattern fails the call as
`invalid_pattern` and names its index. The tool does not rewrite a refused
pattern.

## Locators

A scope names one corpus through a locator:

- An absolute path on the current Machine or a relative path under the entered
  Workspace.
- `machine://<name><absolute path>` on a configured Machine.
- `kb://<space-id>/<path>` or bare `kb://` for the owner's Knowledge Spaces.
- `skill://<name>/<path>` or bare `skill://` for the effective skill catalog.
- `artifact://` searches every artifact in the current Chat, oldest first;
  `artifact://<tool>-<n>` searches one artifact, and `/<part>` selects a
  named part, for example `artifact://bash-12/stdout`.

A path or Machine scope can use `*`, `?`, or a whole-segment `**` glob. A
scope without a glob names one directory or file. Search walks directories
recursively. A Knowledge or skill scope may use its scheme's canonical locator
rules. Search does not parse read selectors in scopes.

The tool refuses unsupported glob operators such as `{a,b}` and `[ab]` as
`invalid_path`, naming the operator. `%2A` and `%3F` spell literal `*` and `?`.

### Artifact scopes

Pattern search accepts `artifact://`, `artifact://<tool>-<n>`, and
`artifact://<tool>-<n>/<part>`. A bare scope visits the current Chat's
artifacts oldest first. A named artifact searches all of its parts; a part
suffix limits the search to that part. Selectors are not supported.

Matching is against each complete source line, even when `read` numbers a long
line as multiple pieces. Passage locators cover every piece of each included
line. The search applies the current `read` finding checks before matching:
withheld lines neither match nor appear as context. Read-refused artifacts or
parts are skipped. A named artifact with at least one readable part searches
those parts and can report `complete`; a bare scope skips refused parts and
continues with readable artifacts. A named artifact or part with no readable
parts is `unavailable` with reason `not_found`. Unknown artifacts have the
same unavailable outcome.

When stored, an artifact holds the ordered result text: the Knowledge notice,
when present, followed by each run's `## <item locator>` heading and its
passages. Warnings, ignored directories, an unfinished file, the remainder,
and the final artifact notice appear only in the inline text. The remainder
names up to ten next corpus items with their artifact line ranges. The final
notice names the artifact and the line from which to continue. A read of the
artifact re-checks the current `read` group for each item and withholds refused
entries without changing line numbers. This check is skipped in `bypass` mode,
which admits permission evaluations without consulting the configured policy.
See [permission modes](../permission-modes.md).

Each file run has at most 20 passages. If it has more, search returns the first
20 in canonical order, marks the twentieth passage `truncated`, and a `read` of
the file reaches the rest.

### Chat scopes

`chat://` searches the owner's Chats. Use `chat://<id>` to limit a search to one
Chat. A `:D` selector narrows the search to a local-date window:
`chat://:D2026-09`, `chat://<id>:D2026-09-01..2026-10-01`, or
`chat://:D2026-09-01..`. Both named endpoint dates are included. Query search
uses the window as a required time range; literal pattern search checks only
eligible messages within it. Chat passages identify their source message with
a `chat://<id>/<seq>:L<start>-<end>` locator.

## Result

The result groups passages by corpus item:

```json
{
  "status": "success",
  "results": [
    {
      "locator": "kb://space-id/guide.md",
      "kind": "knowledge",
      "title": "Guide",
      "passages": [
        {
          "locator": "kb://space-id/guide.md:L8-10",
          "content": "8: Search ...",
          "matches": [8]
        }
      ]
    }
  ],
  "scopes": [{ "scope": "kb://", "outcome": "complete" }],
  "complete": true
}
```

A corpus item has a `locator`, a `kind`, an optional `title`, and its
`passages`. A passage has a `locator`, `content`, and optional matched line
numbers. Each scope entry has its submitted `scope`, an `outcome`, and an
optional `reason`.

Pattern scope outcomes are `complete`, `indexed`, `stopped`, and
`unavailable`. `complete` means the scope reached its full range. `indexed`
means an index may have missed matches. `stopped` means a bound ended the
search. `unavailable` names a scope that could not be searched. A pattern
result carries `complete: false` if any scope is not complete.

A Knowledge result carries the closed untrusted-content `notice`. A result
that exceeds the inline bound may carry an `artifact` locator. The model reads
the stored result as text; the owner's UI groups passages under their corpus
item.

The model-facing text starts with `notice: <text>` when a Knowledge notice is
present, then prints each run under `## <item locator>`. File passage lines use
`N: text` and `*N: text` for matches, with a blank line between passages.
Chat passages instead start with an `@ chat://…` message header, followed by
unnumbered excerpt lines. Warnings follow, then the ranking-unavailable line
when present, ignored directories, an unfinished-file notice, the remainder,
and the artifact or left-out notice. The owner's UI presents the structured
corpus items and passages.

For pattern search, a configured rerank model ranks whole runs only when the
result does not fit inline. Runs stay contiguous; ranking changes neither
matches nor walk outcomes. The result carries `display.rerank` for the owner's
UI, not the model. If every ranking request fails for an ordinary reason,
search keeps the prior order, returns `ranking: "unavailable"`, and renders
`[ranking unavailable; walk order]`; partial success puts judged runs first,
followed by unjudged runs in their prior order.

## Behavior

The `tools.permissions.search` group admits each scope. The `read` group then
admits each candidate passage using its corpus-item locator, without the
passage's line selector. A refused candidate contributes no result. A reject
that matches only a passage selector such as `:L1-2` does not filter that
passage. A backend failure makes only that scope unavailable; other scopes
still run.

The tool checks whether each scope supports the requested mode before
permission evaluation or adapter work. An unknown scheme or invalid scope
fails as `invalid_path`. A scope that does not support a mode fails as
`unsupported_mode` before any scope is admitted.

## Bounds

The input limits above apply per call. The `limit` field bounds inline corpus
items, not the scope walk. Global search bounds and deadlines can stop a walk;
per-scope outcomes report the result. The call deadline is the outer tool
deadline minus a margin: the larger of five seconds and one tenth of the
timeout, but at most half of it. Without a timeout in the call context, search
uses the operator-configured call timeout. See [Native files](../../operator/native-files.md).
A pattern search stopped by a bound or deadline
keeps passages found so far, reports `complete: false`, and names the stop in
`warnings`.

## Errors

Call-level errors prevent a successful result:

- `invalid_input`: the input is malformed or contains incompatible modes.
- `invalid_pattern`: the RE2 engine refused a pattern.
- `invalid_path`: a scope cannot be parsed, has no adapter, or uses a refused
  glob operator.
- `unsupported_mode`: a scope's adapter does not support the requested mode.
- `permission_denied`: the `search` group refused any scope; no scope is
  searched.

An individual scope can instead report `unavailable` with one of these reasons
inside an otherwise successful result. Other scopes still run:

- `path_not_registered`: a host or Machine path is outside the Machine's
  registered roots.
- `not_found`: an exact path was absent or read-refused; an unknown or
  read-refused Chat or artifact looks absent.
- `machine_unavailable`: a required Machine or its daemon is unavailable.
- Other Machine reasons: `machine_not_found`, `machine_identity_mismatch`,
  `machine_update_required`, `machine_protocol_error`, or `machine_unusable`.
- `knowledge_space_unavailable`: the Knowledge root is not configured.
- `knowledge_space_not_configured`: bare `kb://` found no Space of the owner.
- `knowledge_space_not_found`: the named Space is absent or belongs to another
  owner.
- `skill_catalog_unavailable`: the skill catalog is unavailable.
- `skill_unavailable`: the named skill is unavailable.
- `deadline`: a query scope did not answer before the call deadline.
- `timed_out`: the Machine call or the scope's database query timed out.
- `limit_reached`: the Machine refused work at a configured limit.

## Configured by

[Native files](../../operator/native-files.md), [Personal
Knowledge](../../operator/knowledge.md), and [skills](../../operator/skills.md)
configure the scopes that `search` can read. The operator sets the
`tools.permissions.search` group in [tool-call
permissions](../../operator/tool-call-permissions.md).
