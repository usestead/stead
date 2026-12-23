---
"api": patch
---

- The recent-chats digest reads one opening and one latest message per chat
  instead of every message of the listed chats, and after the first digest it
  reads messages only for chats it has not listed yet.
- A Run in a chat without monitors no longer locks the chat row or runs the
  monitor queries after every model step.
- An open Run stream uses one database transaction per poll while the Run is
  quiet, instead of two, and reads only the Run's status.
