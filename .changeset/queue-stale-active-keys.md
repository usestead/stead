---
"api": patch
---

- **Background work no longer stops for a minute or more.** The queue skipped
  the next job of a key that was active when it last counted its jobs. That
  held back a new search index of a Chat, a pull request monitor, or a job
  monitor until the next count. pg-boss is now 12.43.0, and it migrates its
  schema at the first start.
