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
- **History pages end by size** (#2511): a page of the owner history holds whole
  messages up to about 256 KiB, and the response has `hasOlder`. A Chat of long
  replies opens with fewer messages, and older ones load as you scroll up, or by
  themselves when the page does not fill the screen.
- An export of a Chat has all its messages. It stopped at the newest 2,000 without
  a notice before.
- The text of a Chat no longer jumps as a code block comes near the screen. A code
  block that was off the screen had a placeholder height.
