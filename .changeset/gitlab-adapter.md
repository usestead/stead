---
"api": minor
"web": minor
---

- `read` renders `gitlab.com` pages through a new built-in `gitlab` web adapter, on by default: projects,
  directories, files, commits, issues, merge requests with comments and job counts, releases, and jobs. Public
  projects need no configuration. Set `gitlab.instances["gitlab.com"].token` for private projects and job logs.
  Every owner can read what that token reads. Set `tools.webAdapters.gitlab` to `false` to turn the adapter off.
  Boot now fails if you declared your own adapter under the name `gitlab`, so rename it first.
- A GitLab file link's own `#L10-20` anchor selects those lines.
- Link GitLab merge requests to a Chat with the `link` tool or in the **Changes** section of the Session details.
  A merge request shows its title, state, line counts, and CI state, as a pull request does.
