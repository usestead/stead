---
"api": minor
---

- The assistant can record a problem with Stead that it observes during a Run, such as a misbehaving tool, a configuration problem, or a suspected prompt injection, with `report`. Stead adds the Chat, Run, model, version, and time, replaces configured credential values, and stores at most 20 reports per Run. Deleting the Chat deletes its reports. The tool is read-only for permission modes. An existing installation adds `"report": { "allow": true }` to `tools.permissions`, or the calls are rejected; `"report": false` turns the tool off.
