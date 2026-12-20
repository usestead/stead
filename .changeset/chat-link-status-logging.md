---
"api": patch
---

- A Chat link status read that returns nothing now logs one warning with the
  failure class and HTTP status, so a revoked GitHub token or a rate limit is
  visible to the operator instead of silently leaving links without status.
  See [GitHub pull request monitors](../docs/product/operator/github-pull-requests.md#chat-link-status).
