---
"web": patch
---

- Session details list a GitHub pull request monitor in the Jobs section, with
  a link to the pull request, its expiry date and a stop control. Before, a
  monitor showed only beside its background job, and a pull request monitor
  has none.
- Session details read the job and monitor lists every 30 seconds instead of
  every 4 while the server fails those reads, and return to the normal pace
  after one succeeds.
