---
"web": patch
---

- A reader who reaches the top of a long Chat while it refreshes gets the older
  messages. Before, that refresh could swallow the request, and nothing loaded
  until the reader scrolled down and up again.
