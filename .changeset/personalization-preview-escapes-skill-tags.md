---
"web": patch
---

- The personalization preview now escapes `<skill>` and `<available_skills>`
  the way the prompt does, so the text it shows matches what the model
  receives. It previously showed those two tags as written.
