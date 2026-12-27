---
"api": minor
"web": minor
---

- A Run can send a message to another Chat of its owner with `write` on
  `chat://<uuid>`. The message starts a Run there, goes to the live Run as a
  steer does, or waits when that Run cannot take it. A started Run uses the
  Workspace and the model of its own Chat. It takes the lower of two permission
  modes: the mode of the Run that wrote, and the mode the owner last accepted in
  that Chat. If the operator does not enable that mode, it takes the highest
  enabled mode below it. With no such mode, the Run cannot start, and Stead
  refuses a write that needs it. The other Chat writes back with the same call.
  If a message started a Run and that turn sends no written message to the sender
  Chat, its final reply returns one time. A write back gets no such reply. It
  answers the first message that started its turn. A notice returns when a Run
  that a message started fails or expires. For a message that joined a live Run,
  Stead returns neither.
- The transcript shows a message from another Chat, a returned reply, a failure
  notice, and a reply or notice that Stead dropped at the limit. A message that
  waits appears in the pending list, where the owner can delete it. The
  deliveries API reports it with `messageKind`, `senderLocator`, and
  `senderTitle`, and the message history has the new field `droppedMessages`.
- A `write` permission group with `"allow": true` admits messages between Chats
  after this upgrade. A reject clause for `^chat://` refuses new ones from a Run
  that is not `bypass`. Pending messages, final replies, and failure notices
  still go. The release is one revision boundary for the API and every
  worker. See `docs/product/operator/chat-messaging.md` and the steps in
  `docs/product/operator/scaling.md`.
- The queue pause of a Chat is now stored. After a Run ends and starts none of
  the pending owner items, the queue stays paused until the owner sends a
  message, starts a follow-up Run, sends `/compact`, or changes an item to steer
  or interrupt. A Run that a host message started, such as one for a job notice,
  no longer starts a paused owner item when it completes. The deliveries list
  and the live `chat.deliveries` message report the pause as `paused`, and the
  paused label no longer depends on whether a Run is live.
- `runs.maxWritesPerChain` sets how many Chat-to-Chat messages one action of the
  owner can lead to, in all Chats. It takes a whole number from 1, or `null` for
  no limit, and its default is 100.
- An open Chat now shows the notice of a settled background job while the Run
  that received it is live. The notice could be absent until that Run ended.
