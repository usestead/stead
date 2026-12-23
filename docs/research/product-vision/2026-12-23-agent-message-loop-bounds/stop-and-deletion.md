---
type: Research
title: "Agent messages when a session is stopped or deleted"
description: "Compares what agent harnesses do with messages between agents when a person stops, a run fails, or a session is deleted, and what the sender learns."
tags: [agent-communication, cancellation, multi-agent, write-chat]
status: draft
observed: { date: "2026-12-24" }
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24" }
sources:
  - id: omp-hub
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/docs/agent-hub.md#L55-L59"
    title: "oh-my-pi: Agent Hub kill and revive"
  - id: omp-bus
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/irc/bus.ts#L318-L422"
    title: "oh-my-pi: message delivery and receipts"
  - id: omp-wake
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L2222-L2239"
    title: "oh-my-pi: peer messages after a user interrupt"
  - id: omp-idle
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L3324-L3336"
    title: "oh-my-pi: background completions after a user interrupt"
  - id: omp-abort
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L15330-L15440"
    title: "oh-my-pi: session abort"
  - id: omp-dispose
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L8816-L8829"
    title: "oh-my-pi: disposal of a session's own jobs"
  - id: omp-kill
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/async/job-control.ts#L745-L796"
    title: "oh-my-pi: kill of an agent registration"
  - id: omp-tray
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/modes/tray.ts#L1758-L1778"
    title: "oh-my-pi: batch stop and batch kill"
  - id: omp-wait
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/tools/wait.ts#L185-L740"
    title: "oh-my-pi: reply groups and checks during a wait"
  - id: omp-relay
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/task/executor.ts#L3944-L4062"
    title: "oh-my-pi: wake-turn relay and its failure text"
  - id: omp-clear
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/irc-bridge.ts#L152-L171"
    title: "oh-my-pi: pending messages at a session boundary"
  - id: oc-controller
    resource: "https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/docs/concepts/session-controller.md#L31-L63"
    title: "OpenClaw: Stop, reset and delete semantics"
  - id: oc-send
    resource: "https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/docs/concepts/session-tool.md#L103-L386"
    title: "OpenClaw: coordinators, sessions_send modes, results and withdrawal"
  - id: oc-task
    resource: "https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/agents/tools/sessions-send-communication.ts#L245-L291"
    title: "OpenClaw: refusal for a cancelled child task"
  - id: oc-stopping
    resource: "https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/docs/tools/subagents/operations.md#L85-L110"
    title: "OpenClaw: stopping sub-agents"
  - id: oc-notice
    resource: "https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/agents/subagents/registry/subagent-stop-notice.ts#L13-L43"
    title: "OpenClaw: notice for cancelled sub-agents"
  - id: oc-announce
    resource: "https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/docs/tools/subagents/announce.md#L12-L52"
    title: "OpenClaw: child results and end states"
  - id: oc-reply
    resource: "https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/agents/tools/sessions-send-reply-flow.ts#L399-L514"
    title: "OpenClaw: sessions_send wait outcomes"
  - id: cc-resume
    resource: "https://code.claude.com/docs/en/sub-agents"
    title: "Claude Code docs: resume, stop and API errors in subagents"
  - id: cc-teams
    resource: "https://code.claude.com/docs/en/agent-teams#messages-between-agents"
    title: "Claude Code docs: agent teams"
  - id: cc-cross
    resource: "https://code.claude.com/docs/en/cross-session-messaging#message-delivery"
    title: "Claude Code docs: cross-session messaging"
  - id: cc-keys
    resource: "https://code.claude.com/docs/en/interactive-mode#general-controls"
    title: "Claude Code docs: interactive controls"
  - id: cc-view
    resource: "https://code.claude.com/docs/en/agent-view#the-supervisor-process"
    title: "Claude Code docs: background sessions"
  - id: cx-tools
    resource: "https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/tools/handlers/multi_agents_spec.rs#L236-L425"
    title: "Codex: agent message and interrupt tool texts"
  - id: cx-wake
    resource: "https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/session/turn_input.rs#L972-L1086"
    title: "Codex: when agent mail may start a turn"
  - id: cx-flag
    resource: "https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/features/src/lib.rs#L2092-L2098"
    title: "Codex: wake_on_agent_messages feature flag"
  - id: cx-abort
    resource: "https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/tasks/mod.rs#L584-L1226"
    title: "Codex: interrupt of one thread and pending work after it"
  - id: cx-result
    resource: "https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/session_prefix.rs#L20-L42"
    title: "Codex: which child end states produce a message"
  - id: cx-queue
    resource: "https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/agent/control/completion.rs#L97-L135"
    title: "Codex: queue-only delivery of child results"
  - id: cx-send
    resource: "https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/tools/handlers/multi_agents_v2/message_tool.rs#L40-L106"
    title: "Codex: result of an agent message call"
  - id: cx-docs
    resource: "https://learn.chatgpt.com/docs/agent-configuration/subagents"
    title: "Codex docs: subagents"
  - id: cx-wait
    resource: "https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/tools/handlers/multi_agents_v2/wait.rs#L87-L171"
    title: "Codex: wait_agent outcomes"
  - id: cx-close
    resource: "https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/agent/control/legacy.rs#L68-L185"
    title: "Codex: shutdown of an agent tree"
  - id: cx-delete
    resource: "https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/app-server/src/request_processors/thread_delete.rs#L70-L177"
    title: "Codex: thread deletion"
  - id: cx-errors
    resource: "https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/tools/handlers/multi_agents_common.rs#L149-L172"
    title: "Codex: errors for closed and missing agents"
  - id: h-hold
    resource: "https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/gateway/session_queue_hold.py#L1-L40"
    title: "Hermes Agent: queue hold after a person's Stop"
  - id: h-lift
    resource: "https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/gateway/session_authority.py#L1045-L1072"
    title: "Hermes Agent: which input releases the hold"
  - id: h-botmode
    resource: "https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/apps/docs/content/en/user-guide/bot-mode.md#L120-L204"
    title: "Hermes Agent: rooms and message_agent"
  - id: h-receipt
    resource: "https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/gateway/session_bot.py#L397-L475"
    title: "Hermes Agent: archived chats and receipt states"
  - id: h-outcome
    resource: "https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/bots/dm_outcome.py#L15-L37"
    title: "Hermes Agent: outcome sentences for the sender"
  - id: h-wait
    resource: "https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/bots/dm_delivery.py#L501-L543"
    title: "Hermes Agent: sender wait and its limit"
  - id: h-delegation
    resource: "https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/apps/docs/content/en/user-guide/features/delegation.md#L761-L773"
    title: "Hermes Agent: lifetime of delegated work"
  - id: co-stops
    resource: "https://github.com/leepokai/Codync/blob/34daa9c40752b839b3aaf1b5d930c03b557e457e/docs/features/bot-collaboration.md#L43-L89"
    title: "Codync: message runs, stops, failures and restart"
  - id: co-tests
    resource: "https://github.com/leepokai/Codync/blob/34daa9c40752b839b3aaf1b5d930c03b557e457e/host/src/chat/team/tests.rs#L327-L428"
    title: "Codync: Stop tests for both sides"
  - id: r-omp6315
    resource: "https://github.com/can1357/oh-my-pi/issues/6315"
    title: "oh-my-pi issue 6315"
  - id: r-omp11291
    resource: "https://github.com/can1357/oh-my-pi/pull/11291"
    title: "oh-my-pi pull request 11291"
  - id: r-oc205641
    resource: "https://github.com/openclaw/openclaw/pull/205641"
    title: "OpenClaw pull request 205641"
  - id: r-oc169077
    resource: "https://github.com/openclaw/openclaw/issues/169077"
    title: "OpenClaw issue 169077"
  - id: r-oc208599
    resource: "https://github.com/openclaw/openclaw/pull/208599"
    title: "OpenClaw pull request 208599"
  - id: r-h146807
    resource: "https://github.com/NousResearch/hermes-agent/issues/146807"
    title: "Hermes Agent issue 146807"
  - id: r-h159984
    resource: "https://github.com/NousResearch/hermes-agent/issues/159984"
    title: "Hermes Agent issue 159984"
  - id: r-cx31178
    resource: "https://github.com/openai/codex/issues/31178"
    title: "Codex issue 31178"
  - id: r-cc83809
    resource: "https://github.com/anthropics/claude-code/issues/83809"
    title: "Claude Code issue 83809"
  - id: r-cc85949
    resource: "https://github.com/anthropics/claude-code/issues/85949"
    title: "Claude Code issue 85949"
  - id: r-co572
    resource: "https://github.com/leepokai/Codync/pull/572"
    title: "Codync pull request 572"
---

# Agent messages when a session is stopped or deleted

A person can stop or delete a session that takes part in an exchange between agents. This study records what six systems do with the messages, the other sessions, and the sender. It covers [oh-my-pi](../../harnesses/oh-my-pi.md), [OpenClaw](../../harnesses/openclaw.md), [Claude Code](../../harnesses/claude-code.md), [Codex CLI](../../harnesses/codex-cli.md), [Hermes Agent](../../harnesses/hermes-agent.md), and [Codync](../../harnesses/codync.md). The question comes from [ticket 2462](https://github.com/usestead/stead/issues/2462). In Stead, a write to an idle Chat starts a Run, and Stop is per Chat. [Bound units](./bound-units.md) covers what limits a chain of messages. Claims about oh-my-pi and Codex come from source code. Claims about the other open systems come from their pinned documentation and source. Claims about Claude Code, and one about the Codex IDE panel, come from vendor pages that carry no version. The newest release in the Claude Code changelog was 2.1.357. Nothing was run.

## Summary

oh-my-pi lets a peer message start a turn in a session that a person interrupted or killed, although background results do not. Claude Code refuses a message to a subagent that the person stopped, but resumes one that the agent itself stopped. No control was found that stops every session a message chain reached. Stops follow spawn edges in OpenClaw and Hermes Agent, while Codync stops one two-bot conversation and tells each sender. oh-my-pi, Hermes Agent, and Codync tell the sender that the recipient was stopped, while Codex sends the parent nothing for an interrupted child. Reports in both directions exist: work that restarted after a Stop, and senders that waited for a dead recipient.

## A message for a stopped session

"Stopped" means that a person interrupted, aborted, or killed the session. "Finished" means that its last turn ended normally. Star counts were read on 2026-12-24.

| System                      | Adoption                                                               | Stopped session                                                                                                                                                           | Finished session                                                               | What the sender observes                                                                                 | Source                                        |
| --------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| oh-my-pi                    | 41,872 stars                                                           | Starts a turn. After an interrupt, a peer message wakes the session, and other background input only joins its context. A killed subagent is revived from its transcript. | Starts a turn. A parked agent is revived first.                                | A receipt: `injected`, `woken`, `revived`, or `failed` with an error.                                    | [^omp-wake] [^omp-idle] [^omp-hub] [^omp-bus] |
| OpenClaw                    | 396,679 stars                                                          | Not found for a stopped peer session that is not archived. A child task cancelled before delivery is refused.                                                             | `steer` joins an active run and otherwise starts a turn. `notify` starts none. | `steered` or `queued`, or an error. For a cancelled task, the error says that it ended or was cancelled. | [^oc-send] [^oc-task]                         |
| Claude Code, subagents      | Closed product. Its repository is an issue tracker with 160,247 stars. | Refused when the person stopped it. Resumed when Claude stopped it with `TaskStop`.                                                                                       | Resumes in the background.                                                     | Claude is told that the agent was cancelled.                                                             | [^cc-resume]                                  |
| Claude Code, teammates      | Same product                                                           | A message brings back an in-process teammate that is no longer running. The page names no exception for a person's stop.                                                  | Same rule.                                                                     | "Sent" once the mailbox file is written. A failed write is an error.                                     | [^cc-teams]                                   |
| Claude Code, other sessions | Same product                                                           | Not found for a stopped background session.                                                                                                                               | An idle session starts a turn.                                                 | Refusals at the sender for size, bursts, and unreachable targets.                                        | [^cc-cross]                                   |
| Codex CLI                   | 139,793 stars                                                          | `send_message` waits in the mailbox. `followup_task` starts a turn, and an interrupted agent stays available for it.                                                      | Same rule.                                                                     | An empty success result, or an error that the agent is closed or not found.                              | [^cx-tools] [^cx-send] [^cx-errors]           |
| Hermes Agent, Bot Chat      | 275,733 stars                                                          | Messages already queued are held when the Stop asks for a hold. Later input is not held, but waits behind held messages.                                                  | Starts a turn.                                                                 | `queued` with a delivery id. The outcome arrives later.                                                  | [^h-hold] [^h-botmode]                        |
| Codync                      | 2,786 stars                                                            | Open requests in the stopped conversation are cancelled. A later request runs.                                                                                            | Starts a turn in the conversation of the two bots.                             | `queued` with a request id. The outcome arrives as a new turn.                                           | [^co-stops] [^co-tests]                       |

oh-my-pi states the difference between the two kinds of input in its source. After a user interrupt, "only a real peer IRC message justifies waking a fresh turn".[^omp-wake] Job results, launch results, and advisor notes are stored without a turn until a later turn ends on its own.[^omp-idle] The Hub documentation says that a kill "stops the agent until something revives or messages it".[^omp-hub] The Claude Code rule depends on who stopped the subagent. The person can lift the refusal by typing into the subagent's transcript while its row is still visible. After that, a message from Claude can resume it again.[^cc-resume] Codex has a rule for interrupted threads behind a feature flag. With `wake_on_agent_messages`, ordinary agent mail can start a turn on an idle root thread, except when its status is interrupted.[^cx-wake] The flag is marked as under development and is off by default.[^cx-flag] Messages that trigger a turn are outside that exception. After an interrupt, Codex checks for pending work, so a triggering message still in the mailbox starts a new turn.[^cx-abort] Hermes Agent stores its hold, so a restart keeps it. New input from the person or an explicit resume releases it.[^h-hold] The release is an option that only a client's own submission sets, so a delivery from another agent does not lift the hold.[^h-lift] In group rooms, Stop also holds the members until the person mentions them or addresses the whole room. A held member receives the skipped messages on its first turn after release.[^h-botmode]

## How far a stop reaches

| System       | Sessions it spawned                                                                                                                                                                             | Sessions it only messaged                                                                                                                                                                            | Control over several agents                                                                           | Source                                              |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| oh-my-pi     | Interrupt: the abort path does not cancel the agent's background jobs. Kill: disposal cancels the agent's own jobs, and nested children stay stopped.                                           | Not reached. A kill tool call accepts only agents that the caller spawned.                                                                                                                           | Batch stop and batch kill, keyed on the active agents that the person selected in the tray.           | [^omp-abort] [^omp-dispose] [^omp-kill] [^omp-tray] |
| OpenClaw     | `/stop` reaches all hidden sub-agents at every depth. A Stop on one run reaches only that run's children. Child chats opened as visible keep running.                                           | Mostly not reached. Stopping a coordinator that starts chats for the owner cancels an opening message the worker has not accepted. An abort without a run id includes an invited participant's runs. | None found beyond the spawn tree and invited participants.                                            | [^oc-stopping] [^oc-controller] [^oc-send]          |
| Claude Code  | Esc stops the current response. A separate shortcut stops all background subagents. A stopped background session keeps its subagents for its next process, and deletion stops them.             | Not reached. The page says to end one of the sessions or to stop it from receiving messages.                                                                                                         | `Ctrl+X Ctrl+K`, keyed on one session's background subagents.                                         | [^cc-keys] [^cc-view] [^cc-cross]                   |
| Codex CLI    | An interrupt aborts the active turn of one thread. That code path and the app server request behind it contain no walk over descendants. The older close operation shuts down the live subtree. | Not reached.                                                                                                                                                                                         | The vendor page says that the IDE panel can stop all active subagents. No control in the source read. | [^cx-abort] [^cx-close] [^cx-docs]                  |
| Hermes Agent | Stopping the turn leaves background children running. `/stop`, close, and reset end them and their synchronous descendants.                                                                     | Not found for `message_agent` deliveries that the stopped agent sent, in the Bot Mode and delegation pages.                                                                                          | Room Stop, keyed on the room. It cancels queued continuations and holds the members.                  | [^h-delegation] [^h-botmode]                        |
| Codync       | Not applicable to bots, which are permanent. Native subagents stay with their own harness.                                                                                                      | Not reached. Requests that the stopped bot sent keep running. Its queued replies are dropped.                                                                                                        | Stop in a conversation, keyed on one pair of bots. It cancels running and waiting requests there.     | [^co-stops]                                         |

Codync separates two Stop controls by place. Stop in a bot's own chat ends only that chat's turn. Stop in the conversation of two bots cancels every open request in that conversation.[^co-stops] A chain that crosses a third bot uses another conversation, so one Stop does not cover it. This last point follows from the pair key and is not stated in the page. OpenClaw documents the narrow and the wide Stop in one table. `/stop` cancels waiting messages, while a session-wide `sessions.abort` keeps them unless the caller clears the queue.[^oc-controller] A message that joined a run is withdrawn when that run is cancelled.[^oc-send]

## What the sender learns when the recipient ends early

| System          | Recipient failed or timed out                                                                                        | Recipient stopped by a person                                                                       | Does it wake the sender?                                                                       | Source                                     |
| --------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------ |
| oh-my-pi        | A woken subagent sends a message that names the error and links the transcript.                                      | The same message reads "Wake turn was cancelled", with the reason when known.                       | Yes. The notice is an ordinary message. It never causes a relay back.                          | [^omp-relay] [^omp-wait]                   |
| OpenClaw, peer  | A waiting sender gets `error` or `timeout` with `sentBeforeError`. A sender that did not wait must read the history. | Which status a stopped peer returns was not traced.                                                 | Only a sender that is waiting gets the result.                                                 | [^oc-reply] [^oc-send]                     |
| OpenClaw, child | The parent gets the child's end state. The page suggests resuming a failed child.                                    | Children do not report back. A notice names them and says not to restart them unless the user asks. | The Stop notice is read on the parent's next turn.                                             | [^oc-announce] [^oc-notice] [^oc-stopping] |
| Claude Code     | A failed background subagent sends a message with the error and its last output. A teammate tells the lead.          | Not found. A later message to the subagent is refused.                                              | An idle notice can start a turn when the sender asked for one. It covers a session that exits. | [^cc-resume] [^cc-teams] [^cc-cross]       |
| Codex CLI       | An errored child queues a message for its parent.                                                                    | Nothing. The completion formatter returns no message for the interrupted state.                     | No. The message does not trigger a turn, but it ends a running `wait_agent`.                   | [^cx-result] [^cx-queue] [^cx-wait]        |
| Hermes Agent    | One sentence says why there is no answer and whether resending is safe.                                              | "Never answered: the request was cancelled."                                                        | Yes, through the completion notice of the delivery process.                                    | [^h-receipt] [^h-outcome] [^h-botmode]     |
| Codync          | A failed reply.                                                                                                      | A cancelled reply. It says whether partial work may have happened.                                  | Yes, as a reply turn.                                                                          | [^co-stops] [^co-tests]                    |

The oh-my-pi `wait` tool returns early, as earlier notes said. It sorts each asked agent into one group: able to answer, blocked on the caller, waiting on the user, stalled, stopped, or running elsewhere.[^omp-wait] The wait ends as soon as no agent is left in the first group. It checks again on every status change, every change of a block, and every end of an asked agent's turn.[^omp-wait] Each group has its own text for the model. For a stopped or missing agent, the text is "finished its turn without replying. Ask again, or finish without the answer."[^omp-wait] The wait result itself does not separate a person's stop from a normal finish. The relay message does.[^omp-relay]

Other systems have weaker or different equivalents:

- Codex `wait_agent` has three outcomes: mailbox activity, new input, or a timeout. An interrupted child produces no mail, so that child alone cannot end the wait before its timeout.[^cx-wait] [^cx-result]
- Hermes Agent stops waiting after 30 minutes. Its text then separates a teammate that waits for its own user from one that still runs or cannot be reached.[^h-wait] [^h-outcome]
- Claude Code offers a one-time notice when a watched session goes idle or exits. The subscription expires after 12 hours, and Claude is told.[^cc-cross]
- Codync has no wait. Its page says that nothing leaves a request waiting forever.[^co-stops]

A stopped sender is the reverse case. Codync drops replies that are still queued for a sender the person stopped.[^co-stops] A test confirms that the next turn contains only the person's message.[^co-tests] Hermes Agent saves late results of delegated work after an explicit gateway stop, and starts no turn for them.[^h-delegation] oh-my-pi adds late job results to the stopped session's context without a turn, but a peer's reply still wakes it.[^omp-idle] [^omp-wake]

## Deletion

| System       | Queued messages for the deleted session                                       | Later messages and replies to it                                                                    | Sessions it started                                                    | Source                                             |
| ------------ | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------- |
| oh-my-pi     | Dropped when the session is replaced by a new or another session.             | A removed agent fails with "Unknown agent". A killed agent is not removed and can be revived.       | Disposal cancels the jobs it owns.                                     | [^omp-clear] [^omp-bus] [^omp-kill] [^omp-dispose] |
| OpenClaw     | Cancelled.                                                                    | Sends to archived or replaced sessions are refused. A child's result for a deleted chat is dropped. | Hidden sub-agents are stopped after the active run.                    | [^oc-controller] [^oc-send] [^oc-announce]         |
| Claude Code  | Not found.                                                                    | Not found for cross-session messages. A transcript stays available for resume.                      | Background subagents carried over from an earlier process are stopped. | [^cc-view]                                         |
| Codex CLI    | The mailbox is removed when an agent is released.                             | An error says that the agent is closed or not found.                                                | Deletion covers the whole spawn subtree.                               | [^cx-close] [^cx-errors] [^cx-delete]              |
| Hermes Agent | A pending receipt becomes `ambiguous` and is never resent.                    | Archiving retires the Bot Chat. A later delivery uses a new one.                                    | Closing the session ends its background children.                      | [^h-receipt] [^h-delegation]                       |
| Codync       | Open requests are cancelled, and the conversation of the two bots is deleted. | Messages to a deleted bot are rejected. Replies to a deleted sender are dropped.                    | Requests that a deleted sender already made continue.                  | [^co-stops]                                        |

Codync's page contains two statements about a deleted sender. One says that accepted requests survive the sender's deletion. The other says that deleting either bot cancels what was open in their conversation.[^co-stops] The source was not traced far enough to reconcile them. OpenClaw waits up to 15 seconds for the active turn to finish its writes before it deletes a session. After that limit the deletion fails.[^oc-controller]

## Reported failures

These are claims by reporters and pull request authors. No report was reproduced here. The searches used a few keyword queries per repository, so a missing report is not evidence of absence.

**Work that came back after a stop**

- Hermes Agent issue 146807 is open. After `/stop`, the notices of the interrupted subagents woke the parent, which dispatched the cancelled work again. The reporter saw this after two stops, and the agent then changed local files.[^r-h146807] Current documentation says that an explicit gateway stop saves the late result without starting a turn.[^h-delegation]
- oh-my-pi issue 6315 is closed. A subagent stopped by its request budget stayed alive and sent 11,233 messages to its parent in about 19 hours. No kill path reached it. The stop came from a budget, not a person.[^r-omp6315]

**A stop that left agents running**

- OpenClaw issue 169077 is closed. Stopping a parent that had yielded timed out twice, and its children kept running.[^r-oc169077]
- OpenClaw pull request 208599 is merged. Subagents from earlier turns kept running after Esc and nothing said so. The terminal client now counts them.[^r-oc208599]

**A sender that waited or lost the outcome**

- OpenClaw pull request 205641 is merged. Children cancelled by Stop sent no result, and the parent kept waiting for them. The change added the notice described above.[^r-oc205641]
- oh-my-pi pull request 11291 is merged. A failed or cancelled wake turn sent nothing, so a waiting sender could not tell a dead peer from a silent one.[^r-omp11291]
- Hermes Agent issue 159984 is open. The desktop relay does not pass on a `cancelled` receipt, so a sender on another connection waits for its timeout.[^r-h159984]
- Codex issue 31178 is open. After the person interrupted the parent, a child's later result did not reliably reach the main thread.[^r-cx31178]
- Claude Code issue 85949 is closed. Sends returned success into an inbox that nobody read, and the parent waited for replies.[^r-cc85949]

**The opposite complaint**

- Claude Code issue 83809 is open with 10 reactions. A person stopped a subagent by accident and wanted Claude to resume it. The refusal told Claude to treat the work as cancelled.[^r-cc83809]
- Codync pull request 572 is open and unmerged. Its author says that other bots and queued messages wake an agent that the person meant to park. It proposes a pause that holds queued work and refuses new work.[^r-co572]

## Unverified

- **OpenClaw.** The session tool page, the session controller page, and `sessions-send-*.ts` show no check for a stopped session that is not archived. Whether such a send starts a turn was not run. The terminal status that `sessions_send` returns for a run stopped by a person was not traced.
- **Claude Code, internals.** Its source is closed. The pages on subagents, agent teams, cross-session messaging, agent view, and errors were searched. They do not cover a peer message for a stopped background session, a teammate that the person stopped with `x`, or queued messages for a deleted session.
- **Codex, clients.** The interrupt path was read in the core and the app server. The IDE claim comes from an unversioned page, and the client code behind it was not read.
- **Hermes Agent.** The hold applies to the session queue that bot deliveries use. No test for a held `message_agent` delivery was looked for. No rule was found in the Bot Mode page or `gateway/session_bot.py` for a reply whose sender was deleted.
- **oh-my-pi, session deletion.** The removal and replacement paths were read. The effect of deleting a top-level session on another running instance was not traced.

[^omp-hub]: [oh-my-pi: Agent Hub kill and revive](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/docs/agent-hub.md#L55-L59)

[^omp-bus]: [oh-my-pi: message delivery and receipts](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/irc/bus.ts#L318-L422)

[^omp-wake]: [oh-my-pi: peer messages after a user interrupt](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L2222-L2239)

[^omp-idle]: [oh-my-pi: background completions after a user interrupt](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L3324-L3336)

[^omp-abort]: [oh-my-pi: session abort](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L15330-L15440)

[^omp-dispose]: [oh-my-pi: disposal of a session's own jobs](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/agent-session.ts#L8816-L8829)

[^omp-kill]: [oh-my-pi: kill of an agent registration](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/async/job-control.ts#L745-L796)

[^omp-tray]: [oh-my-pi: batch stop and batch kill](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/modes/tray.ts#L1758-L1778)

[^omp-wait]: [oh-my-pi: reply groups and checks during a wait](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/tools/wait.ts#L185-L740)

[^omp-relay]: [oh-my-pi: wake-turn relay and its failure text](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/task/executor.ts#L3944-L4062)

[^omp-clear]: [oh-my-pi: pending messages at a session boundary](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/irc-bridge.ts#L152-L171)

[^oc-controller]: [OpenClaw: Stop, reset and delete semantics](https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/docs/concepts/session-controller.md#L31-L63)

[^oc-send]: [OpenClaw: coordinators, sessions_send modes, results and withdrawal](https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/docs/concepts/session-tool.md#L103-L386)

[^oc-task]: [OpenClaw: refusal for a cancelled child task](https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/agents/tools/sessions-send-communication.ts#L245-L291)

[^oc-stopping]: [OpenClaw: stopping sub-agents](https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/docs/tools/subagents/operations.md#L85-L110)

[^oc-notice]: [OpenClaw: notice for cancelled sub-agents](https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/agents/subagents/registry/subagent-stop-notice.ts#L13-L43)

[^oc-announce]: [OpenClaw: child results and end states](https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/docs/tools/subagents/announce.md#L12-L52)

[^oc-reply]: [OpenClaw: sessions_send wait outcomes](https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/agents/tools/sessions-send-reply-flow.ts#L399-L514)

[^cc-resume]: [Claude Code docs: resume, stop and API errors in subagents](https://code.claude.com/docs/en/sub-agents)

[^cc-teams]: [Claude Code docs: agent teams](https://code.claude.com/docs/en/agent-teams#messages-between-agents)

[^cc-cross]: [Claude Code docs: cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging#message-delivery)

[^cc-keys]: [Claude Code docs: interactive controls](https://code.claude.com/docs/en/interactive-mode#general-controls)

[^cc-view]: [Claude Code docs: background sessions](https://code.claude.com/docs/en/agent-view#the-supervisor-process)

[^cx-tools]: [Codex: agent message and interrupt tool texts](https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/tools/handlers/multi_agents_spec.rs#L236-L425)

[^cx-wake]: [Codex: when agent mail may start a turn](https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/session/turn_input.rs#L972-L1086)

[^cx-flag]: [Codex: wake_on_agent_messages feature flag](https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/features/src/lib.rs#L2092-L2098)

[^cx-abort]: [Codex: interrupt of one thread and pending work after it](https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/tasks/mod.rs#L584-L1226)

[^cx-result]: [Codex: which child end states produce a message](https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/session_prefix.rs#L20-L42)

[^cx-queue]: [Codex: queue-only delivery of child results](https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/agent/control/completion.rs#L97-L135)

[^cx-send]: [Codex: result of an agent message call](https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/tools/handlers/multi_agents_v2/message_tool.rs#L40-L106)

[^cx-docs]: [Codex docs: subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)

[^cx-wait]: [Codex: wait_agent outcomes](https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/tools/handlers/multi_agents_v2/wait.rs#L87-L171)

[^cx-close]: [Codex: shutdown of an agent tree](https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/agent/control/legacy.rs#L68-L185)

[^cx-delete]: [Codex: thread deletion](https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/app-server/src/request_processors/thread_delete.rs#L70-L177)

[^cx-errors]: [Codex: errors for closed and missing agents](https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/tools/handlers/multi_agents_common.rs#L149-L172)

[^h-hold]: [Hermes Agent: queue hold after a person's Stop](https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/gateway/session_queue_hold.py#L1-L40)

[^h-lift]: [Hermes Agent: which input releases the hold](https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/gateway/session_authority.py#L1045-L1072)

[^h-botmode]: [Hermes Agent: rooms and message_agent](https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/apps/docs/content/en/user-guide/bot-mode.md#L120-L204)

[^h-receipt]: [Hermes Agent: archived chats and receipt states](https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/gateway/session_bot.py#L397-L475)

[^h-outcome]: [Hermes Agent: outcome sentences for the sender](https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/bots/dm_outcome.py#L15-L37)

[^h-wait]: [Hermes Agent: sender wait and its limit](https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/bots/dm_delivery.py#L501-L543)

[^h-delegation]: [Hermes Agent: lifetime of delegated work](https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/apps/docs/content/en/user-guide/features/delegation.md#L761-L773)

[^co-stops]: [Codync: message runs, stops, failures and restart](https://github.com/leepokai/Codync/blob/34daa9c40752b839b3aaf1b5d930c03b557e457e/docs/features/bot-collaboration.md#L43-L89)

[^co-tests]: [Codync: Stop tests for both sides](https://github.com/leepokai/Codync/blob/34daa9c40752b839b3aaf1b5d930c03b557e457e/host/src/chat/team/tests.rs#L327-L428)

[^r-omp6315]: [oh-my-pi issue 6315](https://github.com/can1357/oh-my-pi/issues/6315)

[^r-omp11291]: [oh-my-pi pull request 11291](https://github.com/can1357/oh-my-pi/pull/11291)

[^r-oc205641]: [OpenClaw pull request 205641](https://github.com/openclaw/openclaw/pull/205641)

[^r-oc169077]: [OpenClaw issue 169077](https://github.com/openclaw/openclaw/issues/169077)

[^r-oc208599]: [OpenClaw pull request 208599](https://github.com/openclaw/openclaw/pull/208599)

[^r-h146807]: [Hermes Agent issue 146807](https://github.com/NousResearch/hermes-agent/issues/146807)

[^r-h159984]: [Hermes Agent issue 159984](https://github.com/NousResearch/hermes-agent/issues/159984)

[^r-cx31178]: [Codex issue 31178](https://github.com/openai/codex/issues/31178)

[^r-cc83809]: [Claude Code issue 83809](https://github.com/anthropics/claude-code/issues/83809)

[^r-cc85949]: [Claude Code issue 85949](https://github.com/anthropics/claude-code/issues/85949)

[^r-co572]: [Codync pull request 572](https://github.com/leepokai/Codync/pull/572)
