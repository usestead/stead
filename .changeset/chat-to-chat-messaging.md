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
- `runs.maxWritesPerChain` sets how many Chat-to-Chat messages one action of the
  owner can lead to, in all Chats. It takes a whole number from 1, or `null` for
  no limit, and its default is 100. No tool sends such a message yet.
- An open Chat now shows the notice of a settled background job while the Run
  that received it is live. The notice could be absent until that Run ended.
