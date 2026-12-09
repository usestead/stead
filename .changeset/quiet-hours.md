---
"api": minor
"web": minor
---

- Store one quiet-hours window for each owner, in 15-minute steps, with `GET`, `PUT`, and `DELETE` on `/api/v1/me/quiet-hours`. The window is private to its owner and never reaches model context.
- Show a full-page quiet-hours notice when an owner opens Stead inside their window, drawn from the greeting lines. "Open Stead anyway" closes it until the page is hidden or reloaded, and "Adjust quiet hours" opens the new Wellbeing settings page. The notice stops no Run and disables no tool.
- Add a Wellbeing settings section with one switch and a start and end time in 15-minute steps. Every change saves at once.
