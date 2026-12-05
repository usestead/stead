# apps/api/src/knowledge/search

`knowledge_search` is deprecated. The unified `search` tool will replace it
([#1967](https://github.com/usestead/stead/issues/1967)), covering `kb://`
scopes together with paths, Machines, and artifacts.

- Keep it working: fix bugs and security issues, and keep its tests green.
- Do not extend it: no new arguments, ranking, pagination, or result shapes.
  Put that work into the unified `search` tool instead.
- Do not delete it until the unified tool ships with `kb://` scopes.
