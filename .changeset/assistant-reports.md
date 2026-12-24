---
"api": minor
"web": minor
---

- The assistant can record a problem with Stead that it observes during a Run, such as a misbehaving tool, a configuration problem, or a suspected prompt injection, with `report`. Stead adds the Chat, Run, model, version, and time, replaces configured credential values, and stores at most 20 reports per Run. Deleting the Chat deletes its reports. The tool is read-only for permission modes. An existing installation adds `"report": { "allow": true }` to `tools.permissions`, or the calls are rejected; `"report": false` turns the tool off. **Settings → Reports** lists your own reports, newest first, with a count and filter for each type, a link to the turn that produced each one, and a delete action. They are also available at `GET /api/v1/reports`. **Administration → Reports** lists the reports of all users for listed administrators, read-only, with the owner's name and email and without Chat titles or messages (`GET /api/v1/administration/reports`).
