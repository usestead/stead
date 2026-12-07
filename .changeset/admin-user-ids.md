---
"api": major
"web": major
---

- Require an explicit `adminUserIds` list for `/admin` and its organization lifecycle API. Set the intended Stead user IDs before upgrading. An empty or missing list closes Administration without changing organization roles or invalidating sign-in sessions.
