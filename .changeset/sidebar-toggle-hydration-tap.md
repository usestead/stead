---
"@workspace/ui": patch
"web": patch
---

- On a phone, a tap on the sidebar or session-details button while the page is
  still loading opens the sheet. The tap could change the saved desktop
  sidebar state instead, with no visible effect.
