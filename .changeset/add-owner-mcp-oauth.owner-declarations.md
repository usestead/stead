---
"api": minor
"web": patch
---

- An owner declares remote MCP servers of their own with
  `/api/v1/me/mcp/servers`: a name, an `https` URL, and one mode, `oauth`,
  `none`, or `header`. Declarations are not offered in Runs yet.
- A header value is write-only: it is stored as an owner Credential sealed
  with the origin of the URL, and a read returns only the header name and
  whether a value is set. A changed origin or header name needs a new value.
- A name equal to an operator server name or to another declaration of the
  owner, in any ASCII case, is refused, and so is a body with a command, an
  environment, or `authorizationServer`.
- `credential:rotate-keys` re-encrypts header values, and its purge counts
  them under the kind `header`. A purged value leaves the declaration, which
  then shows that no value is set.
