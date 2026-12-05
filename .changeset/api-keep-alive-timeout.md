---
"api": patch
---

- The API keeps idle HTTP connections open for 120 seconds instead of Node's 5.
  A client or reverse proxy that reuses a pooled connection (nginx, AWS ALB and
  Traefik hold theirs for 60 to 90 seconds) no longer fails intermittently with
  a 502 or `ECONNRESET`. Keep the proxy's upstream idle timeout below 120
  seconds. See [Horizontal scaling](../docs/product/operator/scaling.md).
