---
summary: Find regular files and directories by name on a Machine.
read_when:
  - you need to find paths without opening file contents
  - you need to tell a result bound from an incomplete walk
spec:
  - walk-policy
  - tool-call-permissions
configured_by: ../../operator/native-files.md
---

# glob

## Purpose

Find paths by name. Use [`search`](search.md) instead to search file contents.

## Arguments

- `pattern`: One case-sensitive pattern relative to each scope. `*` and `?` match within a segment. A whole `**` segment matches zero or more segments. `*.ts` looks at one level and `**/*.ts` includes deeper paths.
- `scopes`: One to 16 literal directories. The default is the primary Workspace root. Without a Workspace, supply an explicit scope.
- `limit`: One to 20 inline paths. The default is 20. This does not limit the walk.
- `objective`: An optional goal of 1 to 2,000 UTF-16 code units. A configured rank model uses it to order results that exceed the inline bound.

Encode literal `*`, `?`, `[`, `]`, `{`, `}`, and `%` with `%2A`, `%3F`, `%5B`, `%5D`, `%7B`, `%7D`, and `%25`. Patterns cannot be absolute or contain an empty, `.` or `..` segment. Braces and character classes are not operators this tool accepts.

## Locators

Supply a Workspace-relative path, an absolute path on the current Machine, or a [`machine://`](../locators/machine.md) directory. Do not supply selectors or wildcard operators in a scope.

## Result

Each line identifies a regular file or directory and gives a locator accepted by [`read`](read.md). A larger result has an [`artifact://`](../locators/artifact.md) continuation when the Run can read it. The inline entries are a prefix of that artifact. When the artifact is not available, the result gives the omitted count instead.

## Behavior

The tool admits every scope before it starts a walk and checks `read` on every result. It omits refused results without reporting their count. A subsequent directory listing follows the ordinary `read` contract.

The walk includes hidden entries and follows the Machine walk policy. A literal pattern prefix does not override ignores. You can name an ignored directory explicitly as a scope. The walk does not follow symbolic links. It visits scopes in order and visits names in depth-first byte order within each scope. A locator appears at most once.

A configured rank model can reorder an overflowing result. It gets paths and entry kinds, not file contents. The same order applies inline and in the artifact. Ranking does not change match membership or walk status. If ranking is unavailable, the tool reports that it kept canonical order.

## Bounds

The walk has shared time, entry, and result bounds. The inline head also has a text bound. A walk that stops early keeps the admitted results and reports that it is incomplete. An incomplete result with no entries does not prove that no path matches. Narrow the scope before trying again. An artifact continuation does not start another walk.

## Errors

Invalid patterns or scopes are refused before a walk. A permission rejection on any scope rejects the whole call. A Machine failure stops the walk and leaves the result incomplete.

## Configured by

[Native file tools](../../operator/native-files.md#glob).
