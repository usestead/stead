---
"api": patch
---

- A failed database statement no longer puts owner data in the API's
  unexpected-error log or in Sentry. Both now report the error class,
  SQLSTATE, the constraint, table, and column the database names, the
  route, and the stack frames. The SQL, its bind values, and the database
  message are dropped, because Postgres repeats stored values in them, as in
  `Key (name)=(…) already exists`. A failed query's Sentry span drops the
  database message from its status. The client still receives the generic
  500 response. See
  [Observability](../docs/product/operator/observability.md#data-sent).
