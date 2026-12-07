---
"api": minor
"web": minor
"@workspace/ui": minor
---

- Add `search` for pattern search across host and Machine files, Knowledge, and skills. Add `tools.search` bounds and ranking configuration.
- Remove `knowledge_search`. Operators must replace its permission group with `search`, and replace `tools.grep` bounds with `tools.search`.
