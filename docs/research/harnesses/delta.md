---
type: Reference
title: "Delta"
description: "Proprietary Zed workspace whose messages and file edits share one DeltaDB graph, whose desktop runs its own agent or Claude Agent over ACP, and whose AGPL plugin records sessions through the CLI."
resource: "https://github.com/zed-industries/delta-claude/tree/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059"
tags:
  [harness, deltadb, acp, sessions, collaboration, permissions, closed-source]
status: draft
generated:
  by: "grok/grok-4.7"
  at: "2026-12-16"
observed:
  date: "2026-12-16"
  revision: "f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059"
sources:
  - id: delta-nix-readme
    resource: "https://github.com/zed-industries/delta-nix/blob/f39962f81e6a5fb958f64d247d0f000cfe5ba482/README.md#L1-L7"
    title: "The flake says Delta itself is proprietary"
  - id: delta-nix-release
    resource: "https://github.com/zed-industries/delta-nix/blob/f39962f81e6a5fb958f64d247d0f000cfe5ba482/releases.json#L308-L314"
    title: "delta-nix lists the 0.32.3 Linux archives"
  - id: delta-terms
    resource: "https://delta.dev/terms"
    title: "Delta Product Terms, last updated November 18, 2026"
  - id: delta-101
    resource: "https://delta.dev/docs/delta-101"
    title: "Delta 101 scopes itself to public v0.32.3, checked December 11, 2026"
  - id: delta-notes
    resource: "https://delta.dev/docs/whats-in-the-latest"
    title: "Release notes fetched December 16, 2026 lead with 0.32.3"
  - id: delta-core
    resource: "https://delta.dev/docs/concepts/core-concepts"
    title: "A thread owns the conversation and the working copies"
  - id: delta-git
    resource: "https://delta.dev/docs/concepts/delta-and-git"
    title: "Deltas record edits continuously. Git keeps the commits"
  - id: delta-worktrees
    resource: "https://delta.dev/docs/concepts/worktrees"
    title: "The sender's machine runs the turn in that person's checkout"
  - id: delta-blog-arch
    resource: "https://delta.dev/blog/fine-grained-version-control-for-agents"
    title: "October 29, 2026 post on the client DeltaDB graph"
  - id: delta-deltadb
    resource: "https://delta.dev/deltadb"
    title: "DeltaDB page. Self-hosting is a request, not a published server"
  - id: delta-claude-doc
    resource: "https://delta.dev/docs/agents/claude-agent"
    title: "Claude Agent is ACP. Other ACP agents are not supported"
  - id: delta-blog-acp
    resource: "https://delta.dev/blog/claude-agent-in-delta"
    title: "November 12, 2026 post. Codex is described as next"
  - id: delta-home
    resource: "https://delta.dev/index.md"
    title: "Homepage markdown names Codex and other ACP agents"
  - id: delta-cli
    resource: "https://delta.dev/cli"
    title: "The CLI page says Pi support is in progress"
  - id: delta-plugin-doc
    resource: "https://delta.dev/docs/cli/build-a-plugin"
    title: "Plugin guide for recording contract version 8"
  - id: delta-plugin-json
    resource: "https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/.claude-plugin/plugin.json#L1-L16"
    title: "Plugin 0.1.94 declares AGPL-3.0-only"
  - id: delta-plugin-license
    resource: "https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/README.md#L253-L257"
    title: "README licenses the plugin AGPL-3.0-only"
  - id: delta-contract
    resource: "https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/cli/thread-commands.ts#L459-L536"
    title: "The plugin speaks recording contracts 8 through 13"
  - id: delta-require
    resource: "https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/cli/delta-cli.ts#L120-L135"
    title: "requireContract refuses a range this plugin does not speak"
  - id: delta-outbox
    resource: "https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/recording/outbox.ts#L1-L40"
    title: "A 16 MiB cap, and a fenced receipt names the refused turn"
  - id: delta-takeover
    resource: "https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/subagents/subagents.ts#L530-L595"
    title: "A fenced or superseded turn stops the local child"
  - id: delta-snapshot
    resource: "https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/watch/conversation.ts#L27-L32"
    title: "Join context keeps 400,000 characters of the newest rows"
  - id: delta-omitted
    resource: "https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/watch/conversation.ts#L328-L335"
    title: "Omitted join rows are named, not summarized"
  - id: delta-end-snapshot
    resource: "https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/watch/conversation.ts#L667-L697"
    title: "endSnapshot drops older unseen rows past the budget"
  - id: delta-history
    resource: "https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/subagents/delta-threads.ts#L9-L65"
    title: "A subagent handoff keeps 100,000 characters"
  - id: delta-claude-min
    resource: "https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/core/compatibility.ts#L1-L16"
    title: "Claude Code older than 2.1.303 warns and still starts"
  - id: delta-sandbox
    resource: "https://delta.dev/docs/privacy-and-security/sandboxing"
    title: "Permission profiles, default allow, and last matching rule"
  - id: delta-extensions
    resource: "https://delta.dev/docs/extensions/overview"
    title: "Extension v0.1 reviews tools and fails closed"
  - id: delta-mcp
    resource: "https://delta.dev/docs/agents/mcp"
    title: "Remote HTTPS MCP only. Local servers are not supported"
  - id: delta-models
    resource: "https://delta.dev/docs/agents/models-and-providers"
    title: "Hosted models, subscriptions, API keys, and local endpoints"
  - id: delta-privacy
    resource: "https://delta.dev/docs/privacy-and-security/privacy"
    title: "Provider paths, no training claim, telemetry with no off switch"
  - id: delta-security
    resource: "https://delta.dev/docs/privacy-and-security/security"
    title: "TLS, Cloudflare keys at rest, and secret redaction"
  - id: delta-storage
    resource: "https://delta.dev/docs/privacy-and-security/data-storage"
    title: "Where threads live, and what sharing grants"
  - id: delta-cloud
    resource: "https://delta.dev/docs/agents/cloud-runners"
    title: "E2B Cloud Runners and Personal Runners"
  - id: delta-skills
    resource: "https://delta.dev/docs/agents/skills"
    title: "Skills are SKILL.md files under .agents/skills or ~/.agents/skills"
---

# Delta

- **Stack:** The product at [delta.dev](https://delta.dev) is a desktop and browser workspace from Zed Industries. A GitHub repository search for `delta` under `zed-industries` returned `delta-claude` and `delta-nix`. The desktop agent and the DeltaDB server are not in those trees. The flake README says Delta itself is proprietary. A public download does not change that license. [^delta-nix-readme] `delta-claude` at `f08f8eb` is the Claude Code plugin, version 0.1.94, `AGPL-3.0-only`. [^delta-plugin-json][^delta-plugin-license] Doc pages below were fetched on December 16, 2026. They are not git objects. Nothing was run. The desktop binary was not opened.

Delta is Zed's collaborative agent workspace. [Delta 101](https://delta.dev/docs/delta-101) is the release-scoped product reference. The [ACP](../standards/agent-client-protocol.md) note is the protocol. [Conductor](./conductor.md) is a separate closed host whose local chats Delta can import. This page records the docs' account of the workspace and the plugin's recording path. It does not record the desktop turn loop, because that source was not public.

**Study**

1. **The app is proprietary. The plugin is AGPL-3.0-only. The docs pin public behavior to v0.32.3.** The Delta Product Terms were last updated November 18, 2026. They cover the downloadable software and the hosted services Zed operates for Delta. Open-source components keep their own licenses. Notices ship with the software. [^delta-terms] Delta 101 says its scope is public Delta v0.32.3, checked on December 11, 2026. It says the guide describes released behavior. Menu paths are the desktop app unless the page says otherwise. Browser clients do not have every desktop capability. A feature present in source or a staff build is not treated as generally available. [^delta-101] The release notes fetched on December 16, 2026 open with 0.32.3 on December 11, 2026. The 0.32.3 note is a sandbox-prompt fix. 0.32.2, the same day, is a macOS update-damage fix. [^delta-notes] `delta-nix` commit `f39962f` is titled "Add Delta 0.32.3". `releases.json` lists the 0.32.3 Linux archives for `x86_64-linux` and `aarch64-linux`. [^delta-nix-release] `MINIMUM_CLAUDE_VERSION` is `2.1.303`. An older host gets a warning and is not blocked. [^delta-claude-min] Stead keeps [Chat and Run identity in its own database](../../../SPEC.md#9-chats-and-durable-runs). Delta's durable history is Zed's hosted DeltaDB. The terms say Zed stores threads that the customer has not shared. [^delta-terms]

2. **A thread is one causal history of messages and file edits. Git still holds the commits.** A thread is a conversation with an agent. With a project, it also owns working copies of the files it touches. The conversation and the file changes are recorded together, in order. A revert rewinds both. Threads on projects are isolated from each other by default. [^delta-core] A project folder must be the top of a Git checkout with a remote. One remote may use any name. Several remotes require one named `origin`. Delta imports tracked files, uncommitted changes to them, and untracked files Git does not ignore. Ignored untracked files stay on the machine that created them. Adding a path to `.gitignore` does not stop Delta from recording a file Git already tracks. [^delta-git] A delta is one recorded change. It can be a file edit, a file-tree change, a message, a comment, or another shared update. It records who made it and where it sits in the history. Clients each hold a copy. [^delta-git] A checkout Delta creates from your project normally has two remotes. The source remote is the upstream you already had. `local` points at your repository on your machine. On a teammate's machine, or on a Cloud Runner, `local` points at Delta's clone there. A push to `local` on that machine does not reach your project folder. [^delta-git] The October 29, 2026 engineering post describes the client store. Deltas are CRDT nodes in a DAG, stored in local SQLite. A frontier is the tips of that graph. A subagent timeline starts at the parent frontier and shares the DAG, so a merge does not need a Git commit. Sync is a WebSocket per thread. Catch-up walks ancestors to a common version, then exchanges the missing deltas. Each thread's server side is one Cloudflare Durable Object with its own SQLite database. The post says Cloudflare is the first deployment, including single-tenant "bring your own Cloudflare" deployments. It says the design expects an object store, a fault-tolerant Postgres database for authentication, and addressable single-threaded processes with their own transactional storage. [^delta-blog-arch] The DeltaDB page asks teams that want their own infrastructure to contact Zed. It does not publish a server to run. [^delta-deltadb] The post's `Thread` example is a transcript buffer, a name register, a worktree, and a comment map, generated by `#[derive(Replicate)]`. That code is in the post. It was not checked against a repository. [^delta-blog-arch] Stead's [compaction checkpoint leaves source messages in place](../../../SPEC.md#21-compaction-checkpoint). Delta's revert discards later responses and restores the thread's files to the same point. [^delta-101] Those are different operations. The shared order is the part worth reading. The hosted object is not a second Chat authority.

3. **The documented turn runs on the sender's machine. Claude Agent is a second agent over ACP, not a model of the first.** When you send, the agent runs on your machine, in your checkout. A collaborator's send runs on their machine, in their checkout. DeltaDB syncs the file changes. [^delta-worktrees] Managed checkouts are not Git worktrees. The page says that choice avoids a limit on how many threads can share one branch. Isolated subthreads are copy-on-write clones on APFS, Btrfs, and XFS, and full copies otherwise. Threads that adopt the same existing local checkout are not isolated from each other. [^delta-worktrees] Delta 101 says an edit of an earlier message, once sent, drops the later responses and runs again. An in-progress response keeps running until that send. **Send While Agent Is Working** defaults to **Interrupt**, which stops the current response and sends. **Steer** queues the new message for the agent's next step and does not stop the turn. A stopped or failed turn returns queued messages to the composer as drafts. [^delta-101] Soft compaction trims old tool results and does not call a model. Provider compaction summarizes with a model. New threads use soft compaction unless the setting says **Provider**. Automatic compaction can run during a long turn once usage reaches **Compact at**. A failed compaction is a heading in the thread. [^delta-101] Claude Agent connects through ACP and is built on Anthropic's Claude Agent SDK. It is a separate agent. A thread can move from one agent to the other. Delta passes turns the new agent did not see as context. Switching back to Claude continues Claude's own session. Turns from Delta's agent reach Claude as Delta's record, not as Delta's agent's internal state. If that model rejects the conversation as too long, Delta compacts and retries. [^delta-claude-doc] Each execution machine keeps its own Claude session. A turn uses the sender's Claude login. Claude Agent does not run in the browser. [^delta-claude-doc] The Claude Agent page says Claude is the only supported external agent. Other ACP agents and custom agent commands are not supported. [^delta-claude-doc] The November 12, 2026 post says Claude Agent is the first external agent and that a Codex adapter is next. It says each integration is tested before it is offered. [^delta-blog-acp] The homepage markdown names Codex and other ACP agents in the native interface, and the ACP link goes to the Claude Agent doc. [^delta-home] The CLI page says the plugin works with Claude Code, that Pi support is in progress, and that Claude Code cloud sessions, print mode, and SDK sessions are not supported yet. [^delta-cli] A subagent is a subthread with its own transcript. It does not inherit the parent's transcript. Worker implements with full tool access. Scout and Reviewer have terminal and web access and no file-editing tools. The same page says a missing edit tool is not a sandbox, because the terminal can still change files. Worker and Reviewer default to isolated worktrees. Scout defaults to the parent's live worktrees. Delegation defaults to **Only When Asked**. [^delta-101] [The harness owns execution](../../../VISION.md#the-harness-owns-execution). Here the host stores the thread, and the process that runs tools is the sender's selected machine. The desktop loop that decides the next tool call was not read.

4. **The Claude Code plugin records ACP updates through the CLI. Appending a record does not run a turn.** The plugin guide gives the plugin four jobs. Translate activity into records. Keep records until Delta confirms them. Give the agent the activity teammates send. Stop the local turn when someone else takes the thread. It says not to read or write Delta's database. `delta --json thread contract` reports the versions the CLI speaks. The guide describes contract version 8, which it says Delta 0.22.0 introduced. [^delta-plugin-doc] This plugin's `PLUGIN_CONTRACT_MIN` is 8 and `PLUGIN_CONTRACT_MAX` is 13. `contractRefusal` tells the user to update Delta when the CLI's max is below 8, or when the CLI predates `thread contract`. It tells the user to update the plugin when the CLI's min is above 13. A successful `requireContract` check is remembered for the session. A refusal is not, so a retry asks again. [^delta-contract][^delta-require] `thread append` reads JSON Lines. Each record has `schemaVersion`, `sequence`, an optional `turnSequence`, and an ACP update. The guide says appending records activity and does not run messages or tool calls. Streaming chunk updates are rejected. A later record with the same `messageId` replaces the text with the full content so far. A `running` state update starts a turn only when `turnSequence` equals its own `sequence`. [^delta-plugin-doc] `acknowledgedPrefix` accepts a prefix of receipts whose turn association matches. A `fenced` receipt is counted and named. The comment says a caller can stop that turn without waiting for a watch event. A record over 16 MiB throws, and sharing pauses. [^delta-outbox] The guide says `fenced` means the record belongs to a turn someone else took over, and that nothing was written. Resending the same bytes is safe and returns `duplicate`. A lost local sequence cannot restart at 1. The session id has to change, which creates a new thread. `thread watch` starts again from a snapshot. There is no resume cursor. [^delta-plugin-doc] For a child thread, a fenced running turn calls `takeOverChild`. A watch event `producer.turn` with `status` `superseded` does the same. The comment says a long tool call would otherwise delay the stop until the next append. Stopping does not undo tools that already ran. [^delta-takeover][^delta-plugin-doc] On join, `SNAPSHOT_BUDGET` is 400,000. The comment says that is about 100,000 tokens at four characters a token. `endSnapshot` keeps the newest unseen rows inside that character budget. Older rows are left out. `omittedItemsRow` tells the model how many were left out and how to read them with `delta thread show`. It does not summarize them. [^delta-snapshot][^delta-end-snapshot][^delta-omitted] A subagent adoption uses a different budget. `HISTORY_BUDGET` is 100,000 characters. The comment calls that about 25,000 tokens. `historyText` walks newest first, counts characters, and names the omitted count. [^delta-history] Stead's [clients replay an append-only run-event log](../../../SPEC.md#94-run-events). This plugin's watch is a fresh snapshot plus a live tail. A join that hits the character budget is a partial history, and the row says so.

5. **Tools default to allow. An extension that throws blocks the call. The last sandbox rule wins.** The extension page names the tools a review sees: `terminal`, `powershell`, `read_file`, `edit_file`, `apply_patch`, MCP tools, and every other tool Delta runs. The page does not publish the turn loop around those calls. [^delta-extensions] API `0.1` is experimental. An incompatible `package.json` API version is rejected. Extensions run in the desktop app only, in one Node process per thread, outside the terminal sandbox, with the user's permissions. Install uses `npm install --ignore-scripts`. Versions are pinned. They do not auto-update. A load failure, a throw during review, or a timeout past 60 seconds blocks tool calls and shows **Turn Off Extension**. The page says a broken guardrail does not pass as approved. `native.extensions` is hidden from the agent's settings tool. Installing still needs a confirmation card on the machine that runs the turn. [^delta-extensions] Permission profiles are not on every account. If **Settings > Permissions** is absent, the terminal sandbox does not restrict commands. An isolated worktree is not that sandbox. [^delta-sandbox] A profile is ordered sandbox rules plus per-tool and per-server **Allow**, **Ask**, or **Deny**. Conflicting rules for the same resource let the last match win, subject to platform limits. Tools and MCP servers with no rule are allowed. [^delta-sandbox] **Restricted** reads outside the worktree, hides common credential files and the worktree's root `.env`, redacts known sensitive environment variables, and blocks network by default. **Relaxed** is the desktop default. It also allows ordinary writes in the home folder, network, web search, common credential paths such as `~/.ssh`, sensitive environment variables, and the worktree's root `.env`. **Unrestricted** runs without the OS sandbox. [^delta-sandbox] On Linux, a command can pause in flight and ask. A denial fails that access and the command continues. On macOS and Windows, a blocked operation during execution fails with no prompt. A remembered sandbox denial does not remove access the profile already grants. [^delta-sandbox] In a shared thread, each turn uses the executing machine's profile. Network allowances are shared across participants. Local path and socket grants are not. The default union can allow more hosts than one profile lists. **Strict Sharing** limits network access to hosts every participant allows, with an exception for the executing machine's local network. One participant's Strict Sharing applies to the thread. [^delta-sandbox] A subthread starts on the parent's profile and grants. A change in either thread applies to both. A separate profile drops the parent's grants, and Delta asks before giving more access. [^delta-sandbox] MCP servers are remote HTTPS only. Local MCP servers are not supported. Bearer tokens and headers are stored encrypted in the account. [^delta-mcp] Claude Agent keeps its own read, edit, search, and command tools. Connected MCP servers are relayed through the Delta account, so Claude does not receive Delta's credentials. Delta's own tools, when offered as MCP over ACP, refuse calls that need approval instead of showing an approval prompt. [^delta-claude-doc] Skills are `SKILL.md` files. Project skills live in `.agents/skills/<name>/SKILL.md`. Personal skills live in `~/.agents/skills/<name>/SKILL.md`. A same-name project skill wins. A skill that failed to load refuses the send. [^delta-skills] [Approvals](../../../SPEC.md#75-approvals) in Stead are an operator allow or reject at the execution gate. The extension failure mode is the closer match. The default allow, and the last matching sandbox rule, are the parts not to copy.

6. **Hosted model requests go through Zed Cloud. A key you connect is sent to that provider. Zed still stores the thread.** Paid plans include hosted models, metered by token. No API key is required for those. The organization selected in the sidebar supplies them. [^delta-models] ChatGPT, GitHub Copilot, and Grok connect as subscriptions. Zed Cloud stores the OAuth grant and gives devices and Cloud Runners short-lived access tokens. The model request still goes to the provider. A Claude subscription is Claude Agent, not a model of Delta's own agent. [^delta-models][^delta-privacy] API keys cover Anthropic, OpenAI, Google AI Studio, OpenRouter, OpenCode Zen, and OpenCode Go. Delta does not pick keys up from the environment on its own. A compatible provider takes a name, a base URL, an API mode, and an optional key. Delta adds the request path. `{thread_id}` in a custom header becomes the thread id, and that header is omitted when there is no thread. Anthropic-mode models have a prompt-caching setting. OpenAI-compatible thinking options accept names the provider accepts, including names Delta did not list. [^delta-101] A **Fast Model** per provider is what Delta uses for titles, search summaries, turn summaries, and review verdict summaries. On desktop it also covers Ask in the command palette and the welcome thread. [^delta-models] In a shared thread, each person reaches the thread's model through their own providers. A missing provider is replaced by an equivalent model when one exists. Otherwise the recorded model is marked unavailable, and sending waits for another choice. Usage is charged to the person who sends. [^delta-101] The privacy page says a request can include history, collaborator messages, images, tool calls and results, command output, and file content the agent reads. It says Delta does not automatically send every file. A tool can also read bounded excerpts of other threads. The current thread is excluded from that tool. [^delta-privacy] The same page says Delta does not use code or conversations to train models. The product terms say Zed will not use Delta customer data or output to train, fine-tune, evaluate, or improve AI models. [^delta-privacy][^delta-terms] Signing in is required. Telemetry is tied to the account. There is no setting to disable it. The page says telemetry excludes conversations, source code, repository names, remote URLs, and terminal output, and that an error's message text is included. Crash reports go to Sentry with no off switch. A crash report includes a memory dump that can contain thread content. [^delta-privacy] Redaction replaces recognized secret values with `[REDACTED]` before content is stored, synced, or sent to a provider. `[REDACTED BY DELTA SANDBOX]` means the sandbox replaced the value before the process started. `[REDACTED]` in the transcript means the process still had the original. Redaction does not scan arbitrary files. Short or low-entropy values can be missed. Unredact applies to the account. [^delta-security] Data in transit uses TLS. Cloudflare encrypts R2, Durable Objects, KV, and D1 at rest with Cloudflare-managed keys. [^delta-security] [Provider and model configuration](../../../SPEC.md#14-provider-and-model-configuration) stays on the installation. The split worth noting is which path sees the prompt. The storage of unshared threads is separate from that path. [^delta-terms]

7. **The full client is the desktop app. The browser can open a shared thread and run Delta's agent on the replicated files.** Delta 101 says ordinary desktop turns are local. Files, credentials, and environment variables belong to the machine executing the turn. The browser can open shared threads and create threads. Desktop shell access, local checkout management, native menus, and locally stored configuration are not promises about the browser. Agents in the browser can inspect diffs. [^delta-101] The Delta and Git page says browser participants and browser-run agents use the replicated file representation and do not need a checkout. [^delta-git] A phone layout is described for cancel-edit, the thread menu, the runner sheet, and the context ring. This pass did not install a phone client, so those controls are the guide's account. [^delta-101] The composer `@` picker searches people and threads by default. Categories include files, threads, users, terminals, and models. `/` lists skills and built-in commands, including `/approve` and `/request-changes`. [^delta-101] On macOS 14 and later, a completed `html-preview` code block can become an interactive widget. The guide says those widgets cannot reach the network, project files, or Delta tools. Other platforms and the browser show a read-only tab. [^delta-101] Comments attach to the conversation or to a diff. A subthread shortcut can send one comment chain to a new subthread. [^delta-101] Agent Blame records which thread, agent, and person edited a tracked file, and that record syncs with the repository. [^delta-storage] The web client is a reader and a sender. It is not the process that runs Claude Agent. [^delta-claude-doc] Stead's [first-party CLI is backlog](../../../ROADMAP.md#backlog-standalone-personal-node-and-cli). The screen here is a thread that can park a follow-up with **Steer** or cut the turn with **Interrupt**. The queue lives in that client until the turn stops, and then it returns to the composer. [^delta-101]

8. **A Cloud Runner is an E2B sandbox for one person's turns. A Personal Runner is another computer where that person is signed in.** Choosing Cloud starts a runner for your turns in that thread. Each participant chooses separately. Each person who chooses Cloud gets a distinct runner and their own settings. The runner uses the thread on Delta's servers, not the laptop checkout. It cannot read ignored files, linked local files, local services, or credentials that exist only on the computer. [^delta-cloud][^delta-worktrees] The sandbox is Debian Bookworm on Linux x86-64. **Small** is 2 CPUs, 4 GB of RAM, and 15 GB of free disk. **Medium** is 4 CPUs, 8 GB, and 30 GB. **Large** is 8 CPUs, 16 GB, and 50 GB. Two GB of disk stay reserved. Terminals on a runner close after one hour. Up to six Cloud Runners can run at once. They are not available on Student plans. The page says compute is free until plans roll out, and that a limit pauses a running runner. [^delta-cloud] Delta 101 says Cloud Runner is account-gated in v0.32.3, and that Delta enables it per account. [^delta-101] `.agents/setup` runs before the first turn and is not subject to the terminal sandbox. The page says to review it before starting a runner on a repository you do not trust. Runners are snapshotted after that script. `.agents/prepare` runs first, for faster per-checkout work. [^delta-cloud] Sandboxes run on E2B in `us-west-1` or `eu-west-1`. The first runner's Cloudflare region picks the sandbox region. Later runners for that thread stay there. File contents and Git history are in Cloudflare R2. Active deltas are in Durable Objects backed by SQLite. Account settings use the same. Thread and account metadata use Cloudflare KV and D1. [^delta-storage] A Personal Runner sends a turn from another desktop, the web client, or `delta runner serve` to a computer that is signed in. The agent then uses that computer's checkout. Both devices must be the same account. An offline machine stays listed and cannot be selected. [^delta-cloud] Sharing a thread grants its attached repositories. Worktree-history access is repository-wide, so the grant includes every Delta worktree history for each attached repository, including histories not on that thread. Removing every worktree for a repository from the thread removes the access that thread granted. [^delta-storage] **Delete Locally** removes the copy on that computer. It does not reliably remove other devices or the server history. Account deletion is an email to `privacy@zed.dev`, not a control in the app. [^delta-storage] [Local Sandbox execution](../../../ROADMAP.md#then-local-sandbox-execution) is a later Stead stage. A sandbox failure there does not fall back to the host. Delta's setup script is already outside the sandbox that wraps later commands. [^delta-cloud]

**Stead fit**

- High: item 2, for Chat history and file provenance. One graph orders messages and edits, and a revert moves both. Stead's Chat stays the conversation, and a Run stays one turn. The hosted object stays outside that identity. The author attribution on each delta is the mechanism to study.
- High: item 4, for the API and any peer recorder. Sequence numbers, duplicate receipts, and a fenced turn that writes nothing are a contract. The outbox stays until Delta confirms the record. A join names the omitted prefix instead of summarizing it. Stead's [run events](../../../SPEC.md#94-run-events) are the log a second client replays. This watch is not that log.
- High: item 5, for the execution gate. An extension that fails to load, throws, or times out blocks the tool. Tools with no rule are allowed, and the last sandbox rule wins. The failure mode is the part that fits the execution gate. The default allow stays on the caution list.
- Moderate: item 3, for a peer executor. The host thread can move between Delta's agent and Claude Agent. The handoff is a record of turns, not the other process's internal state. Each machine keeps its own Claude session. The homepage names agents the Claude Agent page does not support.
- Moderate: item 6, for provider routing. Hosted prompts go through Zed Cloud. A connected provider receives the request directly, and Zed still stores the thread. Redaction runs before that store. Telemetry has no off switch, and a crash dump can contain thread content.
- Moderate: item 7. A transcript, `@` and `/`, and a choice to queue or interrupt while a turn is live. The queue is returned to the composer when the turn stops. Stead's pending deliveries are rows, so a second client sees them.
- Moderate: item 8, beside the later sandbox stage. The turn's machine is chosen per sender. The cloud sandbox does not see laptop-only files. The repository setup script is not in the terminal sandbox. Sharing one thread grants every worktree history for the attached repositories.
- Low: item 1. Durable history is a hosted service. The desktop loop was not available to read. The plugin's AGPL terms do not license the app.

**Caution:** The homepage names Codex and other ACP agents. The Claude Agent page says Claude is the only supported external agent, and the November 12, 2026 post says a Codex adapter is next. [^delta-home][^delta-claude-doc][^delta-blog-acp] The CLI page says Pi support is in progress. A third-party Pi extension was not reviewed. [^delta-cli] Join context is a character budget of 400,000, which the comment estimates at about 100,000 tokens. The subagent handoff budget is 100,000 characters. Neither path calls a tokenizer in the lines read. [^delta-snapshot][^delta-history] Tools with no permission rule are allowed. The last matching sandbox rule wins. Accounts without **Settings > Permissions** have no terminal sandbox. **Relaxed** can read and write `~/.ssh` and the worktree's root `.env`. [^delta-sandbox] Sharing a thread grants every Delta worktree history for each attached repository. [^delta-storage] The October 29, 2026 post is the author's account of the client. The Durable Object server and the desktop tool loop were not in `delta-claude` or `delta-nix`. [^delta-blog-arch] Nothing was run.

[^delta-nix-readme]: [The flake says Delta itself is proprietary](https://github.com/zed-industries/delta-nix/blob/f39962f81e6a5fb958f64d247d0f000cfe5ba482/README.md#L1-L7)

[^delta-nix-release]: [delta-nix lists the 0.32.3 Linux archives](https://github.com/zed-industries/delta-nix/blob/f39962f81e6a5fb958f64d247d0f000cfe5ba482/releases.json#L308-L314)

[^delta-terms]: [Delta Product Terms, last updated November 18, 2026](https://delta.dev/terms)

[^delta-101]: [Delta 101 scopes itself to public v0.32.3, checked December 11, 2026](https://delta.dev/docs/delta-101)

[^delta-notes]: [Release notes fetched December 16, 2026 lead with 0.32.3](https://delta.dev/docs/whats-in-the-latest)

[^delta-core]: [A thread owns the conversation and the working copies](https://delta.dev/docs/concepts/core-concepts)

[^delta-git]: [Deltas record edits continuously. Git keeps the commits](https://delta.dev/docs/concepts/delta-and-git)

[^delta-worktrees]: [The sender's machine runs the turn in that person's checkout](https://delta.dev/docs/concepts/worktrees)

[^delta-blog-arch]: [October 29, 2026 post on the client DeltaDB graph](https://delta.dev/blog/fine-grained-version-control-for-agents)

[^delta-deltadb]: [DeltaDB page. Self-hosting is a request, not a published server](https://delta.dev/deltadb)

[^delta-claude-doc]: [Claude Agent is ACP. Other ACP agents are not supported](https://delta.dev/docs/agents/claude-agent)

[^delta-blog-acp]: [November 12, 2026 post. Codex is described as next](https://delta.dev/blog/claude-agent-in-delta)

[^delta-home]: [Homepage markdown names Codex and other ACP agents](https://delta.dev/index.md)

[^delta-cli]: [The CLI page says Pi support is in progress](https://delta.dev/cli)

[^delta-plugin-doc]: [Plugin guide for recording contract version 8](https://delta.dev/docs/cli/build-a-plugin)

[^delta-plugin-json]: [Plugin 0.1.94 declares AGPL-3.0-only](https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/.claude-plugin/plugin.json#L1-L16)

[^delta-plugin-license]: [README licenses the plugin AGPL-3.0-only](https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/README.md#L253-L257)

[^delta-contract]: [The plugin speaks recording contracts 8 through 13](https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/cli/thread-commands.ts#L459-L536)

[^delta-require]: [requireContract refuses a range this plugin does not speak](https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/cli/delta-cli.ts#L120-L135)

[^delta-outbox]: [A 16 MiB cap, and a fenced receipt names the refused turn](https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/recording/outbox.ts#L1-L40)

[^delta-takeover]: [A fenced or superseded turn stops the local child](https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/subagents/subagents.ts#L530-L595)

[^delta-snapshot]: [Join context keeps 400,000 characters of the newest rows](https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/watch/conversation.ts#L27-L32)

[^delta-omitted]: [Omitted join rows are named, not summarized](https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/watch/conversation.ts#L328-L335)

[^delta-end-snapshot]: [endSnapshot drops older unseen rows past the budget](https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/watch/conversation.ts#L667-L697)

[^delta-history]: [A subagent handoff keeps 100,000 characters](https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/subagents/delta-threads.ts#L9-L65)

[^delta-claude-min]: [Claude Code older than 2.1.303 warns and still starts](https://github.com/zed-industries/delta-claude/blob/f08f8eb5ef8f55e26f0dc36bd3bb7be6f8eb9059/hooks/core/compatibility.ts#L1-L16)

[^delta-sandbox]: [Permission profiles, default allow, and last matching rule](https://delta.dev/docs/privacy-and-security/sandboxing)

[^delta-extensions]: [Extension v0.1 reviews tools and fails closed](https://delta.dev/docs/extensions/overview)

[^delta-mcp]: [Remote HTTPS MCP only. Local servers are not supported](https://delta.dev/docs/agents/mcp)

[^delta-models]: [Hosted models, subscriptions, API keys, and local endpoints](https://delta.dev/docs/agents/models-and-providers)

[^delta-privacy]: [Provider paths, no training claim, telemetry with no off switch](https://delta.dev/docs/privacy-and-security/privacy)

[^delta-security]: [TLS, Cloudflare keys at rest, and secret redaction](https://delta.dev/docs/privacy-and-security/security)

[^delta-storage]: [Where threads live, and what sharing grants](https://delta.dev/docs/privacy-and-security/data-storage)

[^delta-cloud]: [E2B Cloud Runners and Personal Runners](https://delta.dev/docs/agents/cloud-runners)

[^delta-skills]: [Skills are SKILL.md files under .agents/skills or ~/.agents/skills](https://delta.dev/docs/agents/skills)
