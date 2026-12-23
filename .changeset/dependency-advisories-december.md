---
"api": patch
"web": patch
---

- Update dependencies with critical and high security advisories. The live
  WebSocket gateway moves to `ws` 8.23.2, which fixes a denial-of-service
  defect that a signed-in client could trigger. Chat Markdown and diagrams move to
  `parse5` 8.1.1, `dompurify` 3.5.1, and `es-toolkit` 1.54.0; `parse5` 7 could
  throw on malformed surrogate pairs in raw HTML. Stdio MCP servers start
  through `cross-spawn` 7.1.2, which fixes command injection on Windows.
