---
"web": patch
---

- Long chats stay responsive. Typing in the composer no longer renders the
  transcript again, and a streamed update renders only the reply it changes,
  without that reply's finished tool calls.
- Reopening a chat while its reply is still running shows the reply so far
  sooner. The replayed events are painted at most once per frame.
