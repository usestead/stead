---
"web": patch
"@workspace/ui": minor
---

- Long paths, file names, branch names, and repository remotes that do not fit now drop their middle instead of their end. Paths keep their root and drop whole folders (`/home/leo/…/components/checkout-row.tsx`), file names keep their extension, and branches drop whole words (`stead/…-layout-0192`). This covers Workspace and Machine roots, checkout rows, context-file chips, folder and clone pickers, and media attachment names; the full text stays available on hover and to assistive technology.
