---
"web": patch
---

- **Back to the Chat** and **Back to Settings** on the MCP login page load the app as a new page. Before, the app kept the login page's Content-Security-Policy until a reload, so JSON results of MCP tools stayed blank.
