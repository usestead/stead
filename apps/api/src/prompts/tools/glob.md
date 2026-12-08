Find regular files and directories by name. Use `search` for file contents.

- `pattern` matches paths relative to each scope. `*` and `?` match within one segment. A whole `**` segment matches zero or more segments. For example, `*.ts` looks at one level and `**/*.ts` looks at any depth. Encode literal `*`, `?`, `[`, `]`, `{`, `}`, and `%` with their percent escapes. Do not use absolute patterns, `.` or `..` segments, braces, or character classes.
- `scopes` names literal directories on the current Machine or with `machine://`. Relative directories resolve from the Workspace. If omitted, the Workspace root is the scope. Without a Workspace, name at least one scope. Do not put selectors or wildcards in scopes.
- `objective` is an optional goal for ordering a result that exceeds the inline bound, when the operator configured a rank model. Ranking changes order, not membership. If ranking fails, the result reports that it kept canonical order.
- The walk includes hidden entries and applies the Machine walk policy. It does not follow symbolic links. A returned path is a `read` locator.
- `limit` bounds the inline paths, not the walk. Use the artifact continuation to read more results from the same call. An incomplete result with no matches does not prove absence. Narrow the scope before trying again.
