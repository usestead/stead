---
"web": patch
"@workspace/ui": patch
---

- Opening a long Chat takes less memory, which could end the app on an iPhone. The page first loads the newest 40 messages instead of 100, and older ones still load as you scroll up. A folded group of steps creates its steps when you open it. Sentry session replays leave out the transcript.
- Scrolling back through a Chat no longer shows a reply twice when one Run stored several replies, as a steered Run does.
- A Chat that grew by more than one page while its tab was in the background no longer skips the messages in between when you return.
- Scrolling up in a Chat whose loaded messages are short now always loads the older ones.
