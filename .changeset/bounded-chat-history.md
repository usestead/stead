---
"api": minor
"web": minor
"@workspace/ui": minor
---

- **Large tool results load when you open them** (#2510): the Chat history sends
  a large tool call as a label with its name, state, intent, and short previews.
  The web loads the full input and output when its row opens, and says so when the
  load fails. A Chat with long tool output opens with much less data.
- **BREAKING (API):** in `GET /api/v1/chats/:id/messages`, a tool part over 1 KiB
  carries `bodyDeferred: true` and previews, and context items carry no text. Two
  new owner reads return them in full:
  `GET /api/v1/chats/:chatId/messages/:messageId/tool-calls/:toolCallId` and
  `GET /api/v1/chats/:chatId/messages/:messageId/context-items` (#2510).
