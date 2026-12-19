---
"api": minor
"web": minor
---

- The assistant can link a GitHub pull request to its Chat with `link`, and remove the link with `unlink`. A Chat holds at most 50 links, an archived Chat refuses changes, and a link sends no GitHub request. Both tools are read-only for permission modes. An existing installation adds `"link": { "allow": true }` and `"unlink": { "allow": true }` to `tools.permissions`, or the calls are rejected.
- The Session details **Changes** section lists the Chat's linked pull requests, and the owner can add a link from a pull request URL, pasted or typed with or without `https://`, and remove one from its row. With `github.token` set and `read` admitting the URL, each row shows the state, title, number, line counts, and CI checks; otherwise it shows `owner/repo#number` and the URL. The owner routes are `GET`, `POST`, and `DELETE` under `/api/v1/chats/:chatId/links`.
