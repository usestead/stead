---
"api": minor
"web": minor
"@workspace/ui": minor
---

- Add `search` for pattern search across host and Machine files, Knowledge, skills, Chats, and artifacts, plus ranked query search over Chats. Artifact scopes search stored tool results with whole-source-line matching and current `read` finding checks. Add `tools.search` bounds and ranking configuration.
- Remove `grep`, `knowledge_search`, and `search_conversations`. Operators must replace retired permission groups with `search`, replace `tools.grep` bounds with `tools.search`, and remove any `grep` prompt override or prompt file.
