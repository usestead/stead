---
"web": patch
---

- A pending-message list read that started before a live update now restarts
  instead of putting the older list back, so a queued, steered, or withdrawn
  message no longer reappears or disappears until the next refresh.
