---
type: Research
title: "Agent sessions that a person stopped: refuse, hold, or start"
description: "Compares what agent harnesses and hosted agent products do with later input for a session that a person stopped, with the failures reported for each rule."
tags: [agent-communication, cancellation, multi-agent, write-chat]
status: draft
observed: { date: "2026-12-24" }
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24" }
sources:
  - id: oc-send
    resource: "https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/agents/tools/sessions-send-tool.delivery.ts#L214-L223"
    title: "OpenClaw: sessions_send falls back to a new run"
  - id: oc-clear
    resource: "https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/agents/agent-command.ts#L320-L334"
    title: "OpenClaw: a new run clears the abort marker"
  - id: oc-mark
    resource: "https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/config/sessions/session-run-lifecycle-projection.ts#L257"
    title: "OpenClaw: a killed run sets the abort marker"
  - id: oc-goal
    resource: "https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/auto-reply/reply/goal-continuation.ts#L527-L545"
    title: "OpenClaw: goal and plan continuations check the abort marker"
  - id: omp-deliver
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/irc-bridge.ts#L217-L336"
    title: "oh-my-pi: delivery decision for a peer message"
  - id: omp-strand
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L2222-L2239"
    title: "oh-my-pi: stranded messages after a user interrupt"
  - id: omp-idle
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L3324-L3336"
    title: "oh-my-pi: background completions after a user interrupt"
  - id: omp-reset
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L11311-L11318"
    title: "oh-my-pi: a user turn ends the interrupt suppression"
  - id: cc-teams
    resource: "https://code.claude.com/docs/en/agent-teams#use-subagent-definitions-for-teammates"
    title: "Claude Code docs: agent teams"
  - id: cc-view
    resource: "https://code.claude.com/docs/en/agent-view#the-supervisor-process"
    title: "Claude Code docs: background sessions"
  - id: cc-cross
    resource: "https://code.claude.com/docs/en/cross-session-messaging#see-which-sessions-claude-can-reach"
    title: "Claude Code docs: which sessions Claude can reach"
  - id: cc-log
    resource: "https://github.com/anthropics/claude-code/blob/ff48a07d3757af172f872b73df0d97143f0330d9/CHANGELOG.md"
    title: "Claude Code changelog"
  - id: ds-web
    resource: "https://github.com/deepseek-ai/deepseek-harness/blob/e018ed8b99eca2bef24dcd5299146e4e9ab002c4/.agents/notes/archived/bug-fix/2026-07-31-web-stop-preserves-queue.md#L14-L20"
    title: "DeepSeek Harness: Web stop keeps the queue"
  - id: ds-interrupt
    resource: "https://github.com/deepseek-ai/deepseek-harness/blob/e018ed8b99eca2bef24dcd5299146e4e9ab002c4/packages/subagent/tool-subagent-control/README.md#L47-L51"
    title: "DeepSeek Harness: interrupt_agent"
  - id: ds-goal
    resource: "https://github.com/deepseek-ai/deepseek-harness/blob/e018ed8b99eca2bef24dcd5299146e4e9ab002c4/packages/goal/goal-round-driver/README.md#L53"
    title: "DeepSeek Harness: goal rounds after a cancellation"
  - id: op-stop
    resource: "https://github.com/anomalyco/opencode/blob/42fd2339ef6c5fedfcc767b87d77640ac4a20fa5/packages/core/src/session/execution.ts#L43-L56"
    title: "OpenCode: contract of a session interrupt"
  - id: op-report
    resource: "https://github.com/anomalyco/opencode/blob/42fd2339ef6c5fedfcc767b87d77640ac4a20fa5/packages/core/src/session/execution/subagent-report.ts#L149-L222"
    title: "OpenCode: subagent report delivery"
  - id: op-synthetic
    resource: "https://github.com/anomalyco/opencode/blob/42fd2339ef6c5fedfcc767b87d77640ac4a20fa5/packages/core/src/plugin/skill/opencode/api/session/synthetic.md#L3-L15"
    title: "OpenCode: synthetic session input"
  - id: or-pause
    resource: "https://github.com/stablyai/orca/blob/03b22c68b42e06d97c6d75bddd435a631b3f66ef/src/main/native-chat/agent-session-journal/queued-messages/queued-message-pause.ts#L222-L225"
    title: "Orca: agent mail passes a person's Stop"
  - id: pc-stop
    resource: "https://github.com/paperclipai/paperclip/blob/d5af753ecc476a3096432e630890d34755a10ec9/doc/composer-stop.md#L1-L51"
    title: "Paperclip: composer Stop and task controls"
  - id: pc-wake
    resource: "https://github.com/paperclipai/paperclip/blob/d5af753ecc476a3096432e630890d34755a10ec9/server/src/services/heartbeat/queue.ts#L4677-L4694"
    title: "Paperclip: wakeup of a paused agent"
  - id: t3-doc
    resource: "https://github.com/pingdotgg/t3code/blob/72387102edd43fd1b85f61a2d8bd8946b0d04e16/docs/user/composer.md#L165"
    title: "T3 Code: queued messages after a stop"
  - id: t3-hold
    resource: "https://github.com/pingdotgg/t3code/blob/72387102edd43fd1b85f61a2d8bd8946b0d04e16/apps/server/src/orchestration-v2/Orchestrator.ts#L4169-L4214"
    title: "T3 Code: release of held messages from agents"
  - id: t3-idle
    resource: "https://github.com/pingdotgg/t3code/blob/72387102edd43fd1b85f61a2d8bd8946b0d04e16/apps/server/src/orchestration-v2/CommandPolicy.ts#L253-L261"
    title: "T3 Code: dispatch without an active run"
  - id: oh-tool
    resource: "https://github.com/OpenHands/software-agent-sdk/blob/ed83bf889af3c23cbbd517a48338c243c7031c6e/openhands-tools/openhands/tools/project/definition.py#L185-L196"
    title: "OpenHands: message_worker description"
  - id: oh-note
    resource: "https://github.com/OpenHands/software-agent-sdk/blob/ed83bf889af3c23cbbd517a48338c243c7031c6e/openhands-agent-server/openhands/agent_server/project_prompts.py#L177-L185"
    title: "OpenHands: note for a paused worker"
  - id: oo-state
    resource: "https://github.com/code-yeongyu/oh-my-openagent/blob/18a069350e430ddea5bff76b3a76c7eb1ca183ff/packages/senpi-task/src/state/messageability.ts#L1-L69"
    title: "oh-my-openagent: which tasks accept a message"
  - id: oo-stop
    resource: "https://github.com/code-yeongyu/oh-my-openagent/blob/18a069350e430ddea5bff76b3a76c7eb1ca183ff/packages/omo-opencode/src/hooks/stop-continuation-guard/hook.ts#L88-L101"
    title: "oh-my-openagent: lifetime of a continuation stop"
  - id: go-resume
    resource: "https://github.com/aaif-goose/goose/blob/bdaead165409117679e8b6b9e127a6b66ea3b8ea/crates/goose/src/agents/platform_extensions/summon.rs#L531-L536"
    title: "goose: resume of a cancelled delegate"
  - id: qw-send
    resource: "https://github.com/QwenLM/qwen-code/blob/1199ed4526769a3e5185b3c684b7a59d3c131b80/packages/core/src/tools/send-message.ts#L269-L359"
    title: "Qwen Code: send_message to a background task"
  - id: pa-stop
    resource: "https://github.com/getpaseo/paseo/blob/21f8d9e0c2fd93130dd1111974f54995a44d526d/docs/agent-lifecycle.md#L160-L170"
    title: "Paseo: message delivery and Stop"
  - id: ki-gate
    resource: "https://github.com/Kilo-Org/kilocode/blob/078033f40dca050eb05b99895f3331ec971719b4/packages/opencode/src/kilocode/session/control.ts#L31-L71"
    title: "Kilo Code: pause gate after a stop"
  - id: ki-wake
    resource: "https://github.com/Kilo-Org/kilocode/blob/078033f40dca050eb05b99895f3331ec971719b4/packages/opencode/src/kilocode/wakeup/resume.ts#L78-L88"
    title: "Kilo Code: scheduled wakeup for a paused session"
  - id: ki-pr
    resource: "https://github.com/Kilo-Org/kilocode/pull/13641"
    title: "Kilo Code pull request 13641"
  - id: cu-bg
    resource: "https://forum.cursor.com/t/cursor-agents-working-even-when-stopped-models-keep-going-to-anthropic-and-i-dont-want-that/170055"
    title: "Cursor forum: agents working after Stop"
  - id: cu-goal
    resource: "https://forum.cursor.com/t/goal-cloud-agent-did-not-stop-continued-for-6-hours-and-burned-tokens/169723"
    title: "Cursor forum: cloud agent goal did not stop"
  - id: de-archive
    resource: "https://docs.devin.ai/api-reference/v3/sessions/post-organizations-sessions-archive"
    title: "Devin docs: archive, sleep and terminate"
  - id: de-send
    resource: "https://docs.devin.ai/api-reference/v3/sessions/post-organizations-sessions-messages"
    title: "Devin docs: send a message to a session"
  - id: r-op63875
    resource: "https://github.com/anomalyco/opencode/issues/63875"
    title: "OpenCode issue 63875"
  - id: r-oc222436
    resource: "https://github.com/openclaw/openclaw/issues/222436"
    title: "OpenClaw issue 222436"
  - id: r-oh6010
    resource: "https://github.com/OpenHands/software-agent-sdk/issues/6010"
    title: "OpenHands issue 6010"
  - id: r-pa12576
    resource: "https://github.com/getpaseo/paseo/issues/12576"
    title: "Paseo issue 12576"
  - id: r-t318805
    resource: "https://github.com/pingdotgg/t3code/issues/18805"
    title: "T3 Code issue 18805"
  - id: r-t337196
    resource: "https://github.com/pingdotgg/t3code/issues/37196"
    title: "T3 Code issue 37196"
  - id: r-or27657
    resource: "https://github.com/stablyai/orca/issues/27657"
    title: "Orca issue 27657"
  - id: r-pc15041
    resource: "https://github.com/paperclipai/paperclip/issues/15041"
    title: "Paperclip issue 15041"
---

# Agent sessions that a person stopped: refuse, hold, or start

A person can stop an agent session, and other input can still arrive for it. This study records what thirteen more systems do next, and covers oh-my-pi, OpenClaw, and Claude Code in more depth than [stop and deletion](./stop-and-deletion.md). The question comes from [ticket 2467](https://github.com/usestead/stead/issues/2467). Claims about open systems come from their source or documentation at a pinned commit. Claims about Claude Code, Cursor, and Devin come from vendor pages without a version, except the Claude Code changelog. Nothing was run.

## Summary

Of the thirteen systems in the table, ten start the session for new input, two refuse it, and one holds it. This count uses input that arrives after the stop and does not come from the person. Five of the ten that start still hold messages that were already waiting when the person pressed Stop. Automatic work, such as goal loops, stays stopped in four systems that let an explicit message start the session: oh-my-pi, OpenClaw, DeepSeek Harness, and oh-my-openagent. Every refusal in the table follows a stop that the system stores as a separate state, such as a pause, a cancel, or a terminate. Such a state does not always refuse: OpenHands and Qwen Code start from `paused`, and Devin starts from a suspended session. Reports exist against all three rules.

## oh-my-pi, OpenClaw, and Claude Code

**OpenClaw.** From the source, a later `sessions_send` starts a turn. The tool first tries to join an active run. Without one, it falls back to an ordinary agent run.[^oc-send] No check for an earlier stop was found in the tool files or in the gateway files that admit the run. The stop does leave a marker. A killed run sets `abortedLastRun` on the session.[^oc-mark] The next accepted run clears it, whoever sent the message.[^oc-clear] Automatic goal and plan continuations check the marker and do not run while it is set.[^oc-goal] So OpenClaw starts for an explicit message and stays stopped for its own continuations.

**Claude Code, teammates.** The vendor page says: "When Claude messages an in-process teammate that is no longer running, Claude Code brings it back in the same session."[^cc-teams] The same page says that `x` stops a teammate, and it names no exception for that stop. By the page, the message starts the teammate. No page confirms the case of a teammate that the person stopped.

**Claude Code, background sessions.** The rule for a message to a stopped session was not found. The agent view page lists the person's actions that restart one: attach, reply, `Enter`, or `claude respawn`.[^cc-view] Claude lists local sessions only when they bind an inbox socket, and the page calls them running sessions.[^cc-cross] A search of the documentation site for this case returned no rule. The changelog adds dated facts about the wider product. Version 2.1.281 stopped Claude Tag from resuming a stopped request "when a check-in fired or a background task ended". Version 2.1.348 stopped Claude from restarting a background agent that the person had stopped, after an app restart.[^cc-log]

**oh-my-pi.** A peer message has two paths into an interrupted session. On the direct path, an idle recipient outside plan mode always gets `wakeForIrc`, and the sender's receipt says `woken`.[^omp-deliver] This code does not look at the interrupt. The second path handles messages that arrived while the turn was ending. There the interrupt matters. While its flag `autoResumeSuppressed` is set, a record wakes the session only under this condition: `record.role === "custom" && record.customType === "irc:incoming"`. Every other record joins the context without a turn.[^omp-strand] The suppression ends with the person's next turn.[^omp-reset] It also ends for background results once any later turn ends on its own.[^omp-idle] A turn that a peer woke therefore reopens the session to background results. This last step follows from the code and was not run.

## Rules by system

The Rule column covers new input after the stop. Star counts were read on 2026-12-24. "Not traced" means that the code for that cell was not read.

| System           | Adoption                                                                    | Rule                                                       | What counts as stopped                                                                                                                  | What reopens it                                                                                             | Input covered                                                                                          | What the sender observes                                                                | Source                          |
| ---------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- | ------------------------------- |
| DeepSeek Harness | 299,735 stars                                                               | Start. Messages already waiting for a subagent are held.   | An interrupt of a subagent's turn, by a person or an ancestor agent.                                                                    | Any later `send_message`.                                                                                   | Agent messages and the person's prompts.                                                               | A receipt that the inbox accepted the message (`messageId`), never a reply.             | [^ds-interrupt]                 |
| OpenCode         | 235,898 stars                                                               | Start. Messages already waiting are held.                  | An interrupt. Input admitted before it no longer starts work.                                                                           | Any later input that asks for a run.                                                                        | Synthetic messages, subagent reports, and prompts.                                                     | The admitted inbox item.                                                                | [^op-stop] [^op-synthetic]      |
| Orca             | 210,098 stars                                                               | Start. The person's own waiting messages are held.         | A person's Stop, stored apart from a failure, a clear, and a restart.                                                                   | For the held messages: Resume, or a later turn that the person starts.                                      | Mail from other agents is exempt from the hold.                                                        | Not traced for a stopped chat.                                                          | [^or-pause]                     |
| Paperclip        | 124,103 stars                                                               | Refuse. The person's own message can be held.              | Two controls: a pause of the agent, and a pause hold on a task and its subtasks.                                                        | Only Resume, or the end of a budget pause.                                                                  | Wakeups from agents, schedules, and the system. A task hold also refuses new comments.                 | A `409` conflict that names the pause. A saved message is reported as saved.            | [^pc-wake] [^pc-stop]           |
| T3 Code          | 110,518 stars                                                               | Start. Messages already waiting are held.                  | A person's Stop, or an interrupt by another agent's tool. A provider failure also holds the queue.                                      | For held messages: Resume or a new message from the person. For held agent messages: a later completed run. | Messages from threads, delegated results, and schedules share one queue.                               | `queued`. A reporter found that it does not say the message is held.                    | [^t3-doc] [^t3-hold] [^t3-idle] |
| OpenHands        | 96,267 stars. The rule is in the agent server repository, with 1,553 stars. | Start. The sending agent is told not to send.              | A pause or an interrupt, stored as `paused`. Errors and loops have their own states.                                                    | Any message sent with `run: true`, or an explicit run.                                                      | Coordinator messages. A worker waiting for an approval is refused instead.                             | Success. The coordinator also gets a note that the user paused the worker.              | [^oh-tool] [^oh-note]           |
| oh-my-openagent  | 71,632 stars                                                                | Start after an interrupt. Refuse after a cancel or a kill. | An interrupted task and a cancelled task are different states.                                                                          | Interrupted: the next message, while its session is available. Cancelled: nothing.                          | Messages from the parent agent.                                                                        | `revived` for an interrupted task. `not_continuable` with a reason for a cancelled one. | [^oo-state]                     |
| goose            | 58,168 stars                                                                | Start                                                      | A failed or cancelled delegate.                                                                                                         | The parent's `delegate` call with `resume`.                                                                 | An explicit call by the parent agent. The tool text ties it to the user's request to continue.         | "Resumed subagent" with its id.                                                         | [^go-resume]                    |
| Qwen Code        | 31,557 stars                                                                | Refuse                                                     | A cancelled or failed background task. The status does not record who cancelled it. An interrupted task that was recovered is `paused`. | Cancelled: nothing found. Paused and completed tasks: the next message.                                     | Agent messages to a background task.                                                                   | "Cannot send messages to stopped tasks."                                                | [^qw-send]                      |
| Paseo            | 28,796 stars                                                                | Start. Messages already waiting are held.                  | The stop button, Escape, an agent's `cancel_agent`, or an interrupt from the hub.                                                       | The person's prompt, "a newly admitted message", or Send now on one message.                                | Agent messages, finish notices, and pull request updates share one queue.                              | A receipt that the message is saved. It does not wait for the outcome.                  | [^pa-stop]                      |
| Kilo Code        | 28,396 stars                                                                | Hold. Scheduled wakeups are dropped.                       | A stop of the session's turn. The gate lives in process memory.                                                                         | The next prompt that is not synthetic, or a command.                                                        | Results of background subagents, and scheduled wakeups. No message path between peer agents was found. | Nothing for a result. A dropped wakeup writes "session is paused" to the log.           | [^ki-gate] [^ki-wake] [^ki-pr]  |
| Cursor           | Closed product. Vendor claim by forum staff.                                | Start                                                      | Stop ends the current turn. "Stop All" is broader.                                                                                      | The end of background work.                                                                                 | Background work. Rules for messages from other agents were not found.                                  | Not applicable.                                                                         | [^cu-bg]                        |
| Devin            | Closed product. Vendor claim.                                               | Start from sleep. Refuse after terminate.                  | A suspended session, with `user_request` as one reason. A terminated session is a different state.                                      | Suspended: any message. Terminated: nothing.                                                                | Messages sent through the API, whoever holds the key.                                                  | The page lists `409` and `410` errors, without tying them to a state.                   | [^de-send] [^de-archive]        |

Checked, no such input path or no stated rule:

- **Continue.** Its server has `/pause` and `/message`, and no path from another agent was found there.
- **nanoclaw.** Messages between agents exist, but no control for a person to stop one session was found.
- **GitHub Copilot coding agent.** The page on managing sessions documents Stop and names no later input.
- **Linear.** The protocol tells the agent to halt on a `stop` signal and leaves later prompts to the agent.
- **Replit Agent.** The queue page does not say what Stop does to queued messages.

## Hybrids

Three splits appear, and several systems use more than one.

**Before or after the stop.** DeepSeek Harness, OpenCode, T3 Code, and Paseo hold what was waiting and start for what comes later. Orca does the same for the person's messages. OpenCode's interrupt contract says: "Nothing revives afterwards unless `resume` finds control work to continue".[^op-stop] DeepSeek Harness has the opposite rule for its Web stop button. That stop keeps the queue and then starts the next queued message, because the person queued it on purpose.[^ds-web]

**Explicit message or automatic continuation.** oh-my-pi, OpenClaw, DeepSeek Harness, and oh-my-openagent start for an explicit message, and their automatic work stays stopped. In DeepSeek Harness, a cancelled goal round pauses the goal and "Cancellation never auto-restarts a round".[^ds-goal] In oh-my-openagent, a separate command stops automatic continuation. That stop outlives the person's next messages, because clearing it on any message had made the command useless.[^oo-stop] OpenCode makes no such split for results. A report from a background subagent asks for a run of its parent, so it starts a parent that was stopped earlier.[^op-report] Kilo Code draws the line elsewhere. Only a prompt with content that is not synthetic lifts its gate.[^ki-gate]

**Person or other sender.** Paperclip saves a person's message to a paused agent and refuses the same wakeup from an agent.[^pc-wake] Its composer Stop is stricter: new comments return `409` until Resume, while the interrupted agent may still report its results.[^pc-stop] T3 Code and Orca treat unattended senders more freely than the person. T3 Code releases held messages from agents and schedules after a later run completes, unless that run was stopped too. Its comment gives the reason: "Nobody reviews messages from agents".[^t3-hold] Orca lets agent mail pass a person's Stop.[^or-pause]

OpenHands contradicts itself. The note to the coordinator says that the paused worker "will not run for your messages until the user resumes it".[^oh-note] The description of the tool that sends the message says that a paused worker is run.[^oh-tool] The tool sends `run: true` and refuses only a worker that waits for an approval.

## Reported failures

These are claims by reporters, pull request authors, and vendor staff. None was reproduced here. A few keyword searches per repository were used, so a missing report proves nothing.

**Start: work that came back**

- OpenCode issue 63875 is open. Its author asks for a pause that nothing can wake. A background shell that finishes a minute after the interrupt wakes the model, which spends tokens and edits files.[^r-op63875]
- OpenClaw issue 222436 is closed as completed. A stopped subagent started another turn when a background service exited. The reporter wanted it stopped "until it receives a new instruction".[^r-oc222436]
- OpenHands issue 6010 is open. A person paused a looping agent and then typed messages that told it to stop. Each of the two messages resumed the loop.[^r-oh6010]
- Cursor staff confirmed that background work "wakes the agent back up" after Stop, and offered Stop All as the closest thing to a real stop.[^cu-bg] In another thread, staff said that Stop "doesn't always end the goal". That reporter claims about six hours of unwanted work.[^cu-goal]
- Claude Code 2.1.333 fixed a stopped reply that ran again when a remote session restarted with a background notice queued after the Stop.[^cc-log]

**Hold: messages that were forgotten or stuck**

- Paseo issue 12576 is open. Messages from agents stay held after a Stop until a person acts, and the reporter wants them delivered once the agent is idle.[^r-pa12576] The current documentation says that a newly admitted message reopens the queue.[^pa-stop] The two statements were not reconciled.
- T3 Code issue 18805 is closed. A message held by Stop stayed in the queue after the next turn, and the interface only said "Queued".[^r-t318805]
- T3 Code issue 37196 is closed. An agent stopped a thread during setup and then sent it a message. The tool answered `queued`, and nothing could release the message or told the sender that it was held.[^r-t337196]
- Orca issue 27657 is closed as not planned. A held message from the person stood at the front of the queue and blocked mail from another agent.[^r-or27657]

No report was found of a held message that later resumed work the person did not expect.

**Refuse: work that the person wanted**

- Paperclip issue 15041 is open. Server startup tried to wake a paused agent, got the refusal as an error, and exited in a loop. The reporter had to unpause thirteen agents to start the server.[^r-pc15041]
- Claude Code 2.1.321 fixed agents that were "reported as stopped by the user, and refused a resume" after a service interruption, when nobody had pressed Stop.[^cc-log]
- Claude Code 2.1.349 fixed `Ctrl+C` at an idle prompt, which had stopped background agents for good.[^cc-log]

## Unverified

- **OpenClaw.** The start rule comes from reading the send and run files and searching the admission files. No test that stops a peer and then sends to it was found by file name.
- **Claude Code.** Pages on agent teams, agent view, cross-session messaging, subagents, and tools were read or searched. The errors page was read only in part.
- **Open WebUI (161,939 stars).** Results of subagents and commands start a reply when the chat has no active run. What its Stop control does to that input was not read.
- **Gemini CLI (110,224 stars).** Background completions can start a turn at idle when model steering is enabled. The effect of a cancelled turn was not traced.
- **AionUi (35,008 stars).** Team messaging runs in an external binary whose source is not in the repository.
- **Frameworks.** AG2, AutoGen, LangGraph, CrewAI, and the OpenAI Agents SDK were not examined.
- **DeepSeek Harness.** Whether a background job result starts a session that a person stopped was not traced.
- **T3 Code.** Only parts of a file with 21,612 lines were read. How a delegated result reaches a stopped parent was not established.
- **Cursor and Devin.** Their sources are closed. The Devin pages do not say whether Stop in the interface equals the suspended state.

[^oc-send]: [OpenClaw: sessions_send falls back to a new run](https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/agents/tools/sessions-send-tool.delivery.ts#L214-L223)

[^oc-clear]: [OpenClaw: a new run clears the abort marker](https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/agents/agent-command.ts#L320-L334)

[^oc-mark]: [OpenClaw: a killed run sets the abort marker](https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/config/sessions/session-run-lifecycle-projection.ts#L257)

[^oc-goal]: [OpenClaw: goal and plan continuations check the abort marker](https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/auto-reply/reply/goal-continuation.ts#L527-L545)

[^omp-deliver]: [oh-my-pi: delivery decision for a peer message](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/irc-bridge.ts#L217-L336)

[^omp-strand]: [oh-my-pi: stranded messages after a user interrupt](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L2222-L2239)

[^omp-idle]: [oh-my-pi: background completions after a user interrupt](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L3324-L3336)

[^omp-reset]: [oh-my-pi: a user turn ends the interrupt suppression](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L11311-L11318)

[^cc-teams]: [Claude Code docs: agent teams](https://code.claude.com/docs/en/agent-teams#use-subagent-definitions-for-teammates)

[^cc-view]: [Claude Code docs: background sessions](https://code.claude.com/docs/en/agent-view#the-supervisor-process)

[^cc-cross]: [Claude Code docs: which sessions Claude can reach](https://code.claude.com/docs/en/cross-session-messaging#see-which-sessions-claude-can-reach)

[^cc-log]: [Claude Code changelog](https://github.com/anthropics/claude-code/blob/ff48a07d3757af172f872b73df0d97143f0330d9/CHANGELOG.md)

[^ds-web]: [DeepSeek Harness: Web stop keeps the queue](https://github.com/deepseek-ai/deepseek-harness/blob/e018ed8b99eca2bef24dcd5299146e4e9ab002c4/.agents/notes/archived/bug-fix/2026-07-31-web-stop-preserves-queue.md#L14-L20)

[^ds-interrupt]: [DeepSeek Harness: interrupt_agent](https://github.com/deepseek-ai/deepseek-harness/blob/e018ed8b99eca2bef24dcd5299146e4e9ab002c4/packages/subagent/tool-subagent-control/README.md#L47-L51)

[^ds-goal]: [DeepSeek Harness: goal rounds after a cancellation](https://github.com/deepseek-ai/deepseek-harness/blob/e018ed8b99eca2bef24dcd5299146e4e9ab002c4/packages/goal/goal-round-driver/README.md#L53)

[^op-stop]: [OpenCode: contract of a session interrupt](https://github.com/anomalyco/opencode/blob/42fd2339ef6c5fedfcc767b87d77640ac4a20fa5/packages/core/src/session/execution.ts#L43-L56)

[^op-report]: [OpenCode: subagent report delivery](https://github.com/anomalyco/opencode/blob/42fd2339ef6c5fedfcc767b87d77640ac4a20fa5/packages/core/src/session/execution/subagent-report.ts#L149-L222)

[^op-synthetic]: [OpenCode: synthetic session input](https://github.com/anomalyco/opencode/blob/42fd2339ef6c5fedfcc767b87d77640ac4a20fa5/packages/core/src/plugin/skill/opencode/api/session/synthetic.md#L3-L15)

[^or-pause]: [Orca: agent mail passes a person's Stop](https://github.com/stablyai/orca/blob/03b22c68b42e06d97c6d75bddd435a631b3f66ef/src/main/native-chat/agent-session-journal/queued-messages/queued-message-pause.ts#L222-L225)

[^pc-stop]: [Paperclip: composer Stop and task controls](https://github.com/paperclipai/paperclip/blob/d5af753ecc476a3096432e630890d34755a10ec9/doc/composer-stop.md#L1-L51)

[^pc-wake]: [Paperclip: wakeup of a paused agent](https://github.com/paperclipai/paperclip/blob/d5af753ecc476a3096432e630890d34755a10ec9/server/src/services/heartbeat/queue.ts#L4677-L4694)

[^t3-doc]: [T3 Code: queued messages after a stop](https://github.com/pingdotgg/t3code/blob/72387102edd43fd1b85f61a2d8bd8946b0d04e16/docs/user/composer.md#L165)

[^t3-hold]: [T3 Code: release of held messages from agents](https://github.com/pingdotgg/t3code/blob/72387102edd43fd1b85f61a2d8bd8946b0d04e16/apps/server/src/orchestration-v2/Orchestrator.ts#L4169-L4214)

[^t3-idle]: [T3 Code: dispatch without an active run](https://github.com/pingdotgg/t3code/blob/72387102edd43fd1b85f61a2d8bd8946b0d04e16/apps/server/src/orchestration-v2/CommandPolicy.ts#L253-L261)

[^oh-tool]: [OpenHands: message_worker description](https://github.com/OpenHands/software-agent-sdk/blob/ed83bf889af3c23cbbd517a48338c243c7031c6e/openhands-tools/openhands/tools/project/definition.py#L185-L196)

[^oh-note]: [OpenHands: note for a paused worker](https://github.com/OpenHands/software-agent-sdk/blob/ed83bf889af3c23cbbd517a48338c243c7031c6e/openhands-agent-server/openhands/agent_server/project_prompts.py#L177-L185)

[^oo-state]: [oh-my-openagent: which tasks accept a message](https://github.com/code-yeongyu/oh-my-openagent/blob/18a069350e430ddea5bff76b3a76c7eb1ca183ff/packages/senpi-task/src/state/messageability.ts#L1-L69)

[^oo-stop]: [oh-my-openagent: lifetime of a continuation stop](https://github.com/code-yeongyu/oh-my-openagent/blob/18a069350e430ddea5bff76b3a76c7eb1ca183ff/packages/omo-opencode/src/hooks/stop-continuation-guard/hook.ts#L88-L101)

[^go-resume]: [goose: resume of a cancelled delegate](https://github.com/aaif-goose/goose/blob/bdaead165409117679e8b6b9e127a6b66ea3b8ea/crates/goose/src/agents/platform_extensions/summon.rs#L531-L536)

[^qw-send]: [Qwen Code: send_message to a background task](https://github.com/QwenLM/qwen-code/blob/1199ed4526769a3e5185b3c684b7a59d3c131b80/packages/core/src/tools/send-message.ts#L269-L359)

[^pa-stop]: [Paseo: message delivery and Stop](https://github.com/getpaseo/paseo/blob/21f8d9e0c2fd93130dd1111974f54995a44d526d/docs/agent-lifecycle.md#L160-L170)

[^ki-gate]: [Kilo Code: pause gate after a stop](https://github.com/Kilo-Org/kilocode/blob/078033f40dca050eb05b99895f3331ec971719b4/packages/opencode/src/kilocode/session/control.ts#L31-L71)

[^ki-wake]: [Kilo Code: scheduled wakeup for a paused session](https://github.com/Kilo-Org/kilocode/blob/078033f40dca050eb05b99895f3331ec971719b4/packages/opencode/src/kilocode/wakeup/resume.ts#L78-L88)

[^ki-pr]: [Kilo Code pull request 13641](https://github.com/Kilo-Org/kilocode/pull/13641)

[^cu-bg]: [Cursor forum: agents working after Stop](https://forum.cursor.com/t/cursor-agents-working-even-when-stopped-models-keep-going-to-anthropic-and-i-dont-want-that/170055)

[^cu-goal]: [Cursor forum: cloud agent goal did not stop](https://forum.cursor.com/t/goal-cloud-agent-did-not-stop-continued-for-6-hours-and-burned-tokens/169723)

[^de-archive]: [Devin docs: archive, sleep and terminate](https://docs.devin.ai/api-reference/v3/sessions/post-organizations-sessions-archive)

[^de-send]: [Devin docs: send a message to a session](https://docs.devin.ai/api-reference/v3/sessions/post-organizations-sessions-messages)

[^r-op63875]: [OpenCode issue 63875](https://github.com/anomalyco/opencode/issues/63875)

[^r-oc222436]: [OpenClaw issue 222436](https://github.com/openclaw/openclaw/issues/222436)

[^r-oh6010]: [OpenHands issue 6010](https://github.com/OpenHands/software-agent-sdk/issues/6010)

[^r-pa12576]: [Paseo issue 12576](https://github.com/getpaseo/paseo/issues/12576)

[^r-t318805]: [T3 Code issue 18805](https://github.com/pingdotgg/t3code/issues/18805)

[^r-t337196]: [T3 Code issue 37196](https://github.com/pingdotgg/t3code/issues/37196)

[^r-or27657]: [Orca issue 27657](https://github.com/stablyai/orca/issues/27657)

[^r-pc15041]: [Paperclip issue 15041](https://github.com/paperclipai/paperclip/issues/15041)
