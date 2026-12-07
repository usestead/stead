---
summary: "Retired search_conversations tool and its replacement"
spec: chat-search
read_when:
  - you are upgrading an instance that used search_conversations
---

# search_conversations (retired)

`search_conversations` is retired. Use [`search`](search.md) with a `chat://`
scope for Chat discovery, or [`read`](read.md) on `chat://:D…` for a date
listing. Use native `read` to inspect returned Chat locators.

Remove `search_conversations` prompt overrides. Startup refuses that prompt id
with guidance to use `search` or a `chat://:D` date listing. A stale permission
group for the retired tool is inert.
