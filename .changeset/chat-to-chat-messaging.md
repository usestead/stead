---
"api": minor
"web": patch
---

- The queue pause of a Chat is now stored. After a Run ends and starts none of
  the pending owner items, the queue stays paused until the owner sends a
  message, starts a follow-up Run, sends `/compact`, or changes an item to steer
  or interrupt. A Run that a host message started, such as one for a job notice,
  no longer starts a paused owner item when it completes. The deliveries list
  and the live `chat.deliveries` message report the pause as `paused`, and the
  paused label no longer depends on whether a Run is live.
