---
"api": patch
---

- `bash` accepts the variables in `env`. The declaration sent to the model
  allowed no keys, so each call that used `env` failed as invalid arguments. On
  the host and on a configured Machine, a call that names a managed base variable
  such as `PATH` is now refused by name before the command starts.
  An allow rule on `command` does not limit `env`; see the accepted risks in the
  [threat model](../docs/product/threat-model.md#accepted-risks).
