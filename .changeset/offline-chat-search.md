---
"web": patch
---

- A chat search in the command palette that you make while offline now says that it could not search, and runs again when the connection returns. It used to show "No matches".
- When a chat search fails, the palette still lists your recent chats whose titles match.
- After a chat search in the command palette, the first result is highlighted, so Enter opens it. When recent chats were listed before the search, often no result was highlighted and Enter did nothing.
- A recent chat that is highlighted in the command palette stays highlighted when it gets a new title. It used to lose the highlight, and Enter did nothing.
