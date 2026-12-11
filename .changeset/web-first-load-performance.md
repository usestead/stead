---
"web": minor
---

- The signed-in pages now arrive rendered: the first HTML holds your name,
  chats, pins, models, the new-chat greeting, and an opened chat's messages,
  instead of filling them in after the page loads. The greeting uses a
  `time_zone` cookie that the browser stores on the first visit.
- The composer accepts a message as soon as the page is interactive. It no
  longer waits for the message renderer to download.
