---
type: Research
title: "Units that bound message chains between agents"
description: "Classifies what agent systems and network protocols count to bound message chains, where each counter lives, how each unit has failed, and how each grades against five Chat-to-Chat scenarios."
tags: [agent-communication, loop-bounds, multi-agent, write-chat]
status: draft
observed: { date: "2026-12-23" }
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-23" }
sources:
  - id: prior-study
    resource: "https://github.com/usestead/stead/blob/aac6365697aa5de5c15d4c226a3e5b976a90e58e/research/loop-bounds/hop-bound-research.md"
    title: "Earlier study: how agent systems bound message loops"
  - id: hermes-chain
    resource: "https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/agent/bot_chain.py#L1-L178"
    title: "Hermes Agent: Bot Mode chain gate"
  - id: hermes-guard
    resource: "https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/gateway/bot_loop_guard.py#L1-L243"
    title: "Hermes Agent: gateway bot loop guard"
  - id: hermes-docs
    resource: "https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/apps/docs/content/en/user-guide/bot-mode.md#L198-L204"
    title: "Hermes Agent: Bot Mode messages and exchange limits"
  - id: hermes-wake
    resource: "https://github.com/NousResearch/hermes-agent/issues/167952"
    title: "Hermes issue 167952: a background wake counts as a hop"
  - id: hermes-steer
    resource: "https://github.com/NousResearch/hermes-agent/issues/167953"
    title: "Hermes issue 167953: a steer does not end the hop count"
  - id: hermes-fan-in
    resource: "https://github.com/NousResearch/hermes-agent/issues/159446#issuecomment-7249566112"
    title: "Hermes issue 159446: refused review, and fan-in replies that spend the cap"
  - id: hermes-reply
    resource: "https://github.com/NousResearch/hermes-agent/issues/161405"
    title: "Hermes issue 161405: a new ask dropped as a reply to a reply"
  - id: hermes-telegram
    resource: "https://github.com/NousResearch/hermes-agent/issues/91481"
    title: "Hermes issue 91481: 132 messages between two unguarded bots"
  - id: openclaw-send
    resource: "https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/docs/concepts/session-tool.md#L325-L392"
    title: "OpenClaw: sessions_send modes and results"
  - id: openclaw-once
    resource: "https://github.com/openclaw/openclaw/pull/162227"
    title: "OpenClaw pull request 162227: deliver a peer's reply once"
  - id: openclaw-pair
    resource: "https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/plugin-sdk/pair-loop-guard-runtime.ts#L58-L190"
    title: "OpenClaw: pair loop guard runtime"
  - id: openclaw-cycle
    resource: "https://github.com/openclaw/openclaw/issues/37842"
    title: "OpenClaw issue 37842: cycles of three agents bypass a pair counter"
  - id: openclaw-slow
    resource: "https://github.com/openclaw/openclaw/issues/200055"
    title: "OpenClaw issue 200055: a loop slower than the pair window"
  - id: claude-cross
    resource: "https://code.claude.com/docs/en/cross-session-messaging#limitations"
    title: "Claude Code v2.1.357 documentation: cross-session messaging limits"
  - id: claude-fan-out
    resource: "https://github.com/anthropics/claude-code/issues/77361"
    title: "Claude Code issue 77361: 877 agents under a five-level depth limit"
  - id: claude-replay
    resource: "https://github.com/anthropics/claude-code/issues/103316"
    title: "Claude Code issue 103316: replayed calls spend the workflow total"
  - id: codex-send
    resource: "https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/tools/handlers/multi_agents/send_input.rs#L34-L163"
    title: "Codex CLI: send_input handler"
  - id: omp-wake
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/irc/mesh-link.ts#L31-L74"
    title: "oh-my-pi: per-peer wake budget"
  - id: omp-progress
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/irc/mesh-link.ts#L335-L343"
    title: "oh-my-pi: a progress note skips the wake budget"
  - id: omp-bridge
    resource: "https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/irc-bridge.ts#L214-L334"
    title: "oh-my-pi: delivery into a streaming or idle session"
  - id: openhands
    resource: "https://github.com/OpenHands/software-agent-sdk/blob/e463c498dae8d12e183b221efa39d0b2d140d67a/openhands-tools/openhands/tools/task/manager.py#L267-L303"
    title: "OpenHands SDK: iteration limit of a delegated task"
  - id: metagpt
    resource: "https://github.com/FoundationAgents/MetaGPT/blob/11cdf466d042aece04fc6cfd13b28e1a70341b1f/metagpt/team.py#L92-L140"
    title: "MetaGPT: team rounds and investment"
  - id: langgraph
    resource: "https://github.com/langchain-ai/langgraph/blob/2d0dc8c66c5b11e74e58dbe7fa01a09b28158d26/libs/langgraph/langgraph/pregel/_loop.py#L1972-L1982"
    title: "LangGraph: step limit computed on resume"
  - id: chatdev
    resource: "https://github.com/OpenBMB/ChatDev/blob/464a681ba7bda869db97a50c5fa707c9a0fb57a0/docs/user_guide/en/execution_logic.md#L109-L120"
    title: "ChatDev: cycle execution limits"
  - id: openai-state
    resource: "https://github.com/openai/openai-agents-python/blob/f0a2af8585223d350a2d730e19042a24aac8c94c/src/agents/run_state.py#L1153-L1156"
    title: "OpenAI Agents SDK: serialized turn count"
  - id: adk
    resource: "https://github.com/google/adk-python/blob/3a4b783ab83b2f9a549faae62718694ddc9227cc/src/google/adk/tools/agent_tool.py#L409-L414"
    title: "Google ADK: model call ceiling of a nested agent"
  - id: codync-rounds
    resource: "https://github.com/leepokai/Codync/blob/34daa9c40752b839b3aaf1b5d930c03b557e457e/docs/features/bot-collaboration.md#L87-L91"
    title: "Codync: bot collaboration limits"
  - id: codync-limits
    resource: "https://github.com/leepokai/Codync/blob/34daa9c40752b839b3aaf1b5d930c03b557e457e/docs/plans/bot-messaging-limits.md#L28-L145"
    title: "Codync: bot messaging limits and the removed hop limit"
  - id: codync-guard
    resource: "https://github.com/leepokai/Codync/blob/34daa9c40752b839b3aaf1b5d930c03b557e457e/host/crates/network/src/guard.rs#L1-L69"
    title: "Codync: network guard"
  - id: openduet
    resource: "https://github.com/CopilotKit/OpenDuet/blob/3aa593b4fd50c04d1b4407fef884be22256deb9f/openbot/server/src/agents/handoff.ts#L154-L181"
    title: "OpenDuet: handoff depth and per-run caps"
  - id: framework-handoff
    resource: "https://github.com/microsoft/agent-framework/blob/7e23e3f1c7e8ef2f19169da71cc72cba02974731/python/packages/orchestrations/agent_framework_orchestrations/_handoff.py#L470-L501"
    title: "Microsoft Agent Framework: handoff turn counter"
  - id: framework-runner
    resource: "https://github.com/microsoft/agent-framework/blob/7e23e3f1c7e8ef2f19169da71cc72cba02974731/python/packages/core/agent_framework/_workflows/_runner.py#L97-L187"
    title: "Microsoft Agent Framework: workflow iteration limit"
  - id: crewai-loop
    resource: "https://github.com/crewAIInc/crewAI/issues/330"
    title: "CrewAI issue 330: infinite loop with allow_delegation"
  - id: adk-shared
    resource: "https://github.com/google/adk-python/issues/8053"
    title: "Google ADK issue 8053: one shared call limit across a large fan-out"
  - id: rfc3834
    resource: "https://www.rfc-editor.org/rfc/rfc3834.html#section-2"
    title: "RFC 3834: when not to send automatic responses"
  - id: rfc5321
    resource: "https://www.rfc-editor.org/rfc/rfc5321.html#section-6.3"
    title: "RFC 5321: loop detection"
  - id: rfc791
    resource: "https://www.rfc-editor.org/rfc/rfc791.html#section-3.1"
    title: "RFC 791: Time to Live"
  - id: rfc8200
    resource: "https://www.rfc-editor.org/rfc/rfc8200.html#section-3"
    title: "RFC 8200: IPv6 Hop Limit"
  - id: rfc1700
    resource: "https://www.rfc-editor.org/rfc/rfc1700.html"
    title: "RFC 1700: IP Time to Live parameter"
  - id: rfc3261
    resource: "https://www.rfc-editor.org/rfc/rfc3261.html#section-8.1.1.6"
    title: "RFC 3261: Max-Forwards"
  - id: rfc5393
    resource: "https://www.rfc-editor.org/rfc/rfc5393.html#section-1"
    title: "RFC 5393: amplification in SIP forking proxies"
  - id: rfc9110
    resource: "https://www.rfc-editor.org/rfc/rfc9110.html#section-7.6.2"
    title: "RFC 9110: Max-Forwards"
  - id: bolt
    resource: "https://github.com/slackapi/bolt-js/blob/2b56f7db2450fa300d99dc8df0b5ad3efc3e1d6a/src/middleware/builtin.ts#L322-L350"
    title: "Slack Bolt for JavaScript: ignoreSelf middleware"
  - id: discordpy
    resource: "https://github.com/Rapptz/discord.py/blob/f21785ac6ba3df7131be4a8ba4d279bf5f72bd61/discord/ext/commands/bot.py"
    title: "discord.py: process_commands"
---

# Units that bound message chains between agents

## Summary

Turn count is the most common unit, then depth, and neither bounds how many messages one root message causes. A reported Claude Code run reached 877 agents under a working five-level depth limit.[^claude-fan-out] SIP met the same failure with a hop limit of 70 and added a separate breadth limit.[^rfc5393] Pair rates stop fast loops, but reported loops ran below the window or passed through a third agent.[^openclaw-slow] [^openclaw-cycle] Path and chain counters also cut wanted work, and Codync removed its default local chain cap for that reason.[^codync-limits] For messages that join a live turn, Hermes leaves its hop count unchanged, and oh-my-pi's receiver budget counts them between processes.[^hermes-steer] [^omp-wake]

## Agent systems by adoption

Stars were read from the GitHub API on 2026-12-23. Limits are defaults. "Sender sees" describes the agent or caller that hits the limit. "Source" marks behavior read in code or repository documentation. "Vendor" marks a hosted documentation page. "Report" marks an issue filed by a user, which was not reproduced here.

| System (stars)                            | Unit                                                                                                              | Limit                                                                        | Counter location                                                                                       | Reset                                                  | Sender sees                                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| OpenClaw (396,678)                        | reply-once for `sessions_send`, pair rate on channels                                                             | reply returned once, 20 events in 60 s per pair                              | process memory for the pair                                                                            | time, 60 s cooldown                                    | a receipt for sends, silence for a dropped channel message[^openclaw-once] [^openclaw-pair] |
| Hermes Agent (275,729)                    | Bot Mode: depth plus sends of the current turn. Channels: chain total and rate per conversation. Both: reply-once | 4 hops on both paths, 20 channel messages in 300 s                           | Bot Mode: message envelope plus process memory by session id. Channels: process memory by conversation | a person's message, or 600 s idle for the memory entry | Bot Mode: refusal text. Channels: nothing[^hermes-chain] [^hermes-guard]                    |
| OpenCode (235,655)                        | depth of spawned sessions, `none` for follow-ups                                                                  | 1 level                                                                      | parent links of sessions                                                                               | not applicable                                         | tool error[^prior-study]                                                                    |
| Claude Code (closed, tracker has 160,245) | pair rate across sessions, depth for subagents                                                                    | about 30 recent sends, 3 levels                                              | not published                                                                                          | time, or a prompt after a long exchange                | refusal text, or `Not delivered`[^claude-cross] [^prior-study]                              |
| Codex CLI (139,799)                       | `none` for messages, depth for V1 spawns                                                                          | V1 depth 1                                                                   | thread registry                                                                                        | not applicable                                         | submission id with no count[^codex-send] [^prior-study]                                     |
| OpenHands (96,201, SDK 1,550)             | turn count per conversation                                                                                       | child inherits the parent's limit                                            | process memory of one run                                                                              | each run                                               | run stops[^openhands]                                                                       |
| MetaGPT (71,853)                          | chain total of team rounds and spend                                                                              | 3 rounds and 10.0 through `Team.run`, 5 rounds and 3.0 through the CLI       | local variable and cost manager                                                                        | each `run` for rounds                                  | loop ends, or `NoMoneyException`[^metagpt]                                                  |
| CrewAI (62,186)                           | turn count per agent                                                                                              | `max_iter` 25                                                                | executor state                                                                                         | each task                                              | forced final answer[^prior-study]                                                           |
| AutoGen (62,042, archived)                | turn count per team run                                                                                           | none unless set                                                              | group chat manager                                                                                     | each limit stop                                        | stop reason[^prior-study]                                                                   |
| LangGraph (46,712)                        | turn count (super-steps)                                                                                          | 10,007                                                                       | loop object, recomputed on resume                                                                      | each invocation                                        | `GraphRecursionError`[^langgraph] [^prior-study]                                            |
| oh-my-pi (41,871)                         | pair rate between processes, `none` within one                                                                    | 20 messages in 10 min per sending process. Progress notes are exempt         | process memory of the receiver                                                                         | time, or user input at the receiver                    | failed receipt that names the budget[^omp-wake]                                             |
| ChatDev (35,006)                          | turn count per graph cycle                                                                                        | 100 iterations                                                               | workflow execution state                                                                               | each execution                                         | forced termination[^chatdev]                                                                |
| OpenAI Agents SDK (31,518)                | turn count, handoffs included                                                                                     | 10                                                                           | serialized run state                                                                                   | each new run                                           | `MaxTurnsExceeded`[^openai-state] [^prior-study]                                            |
| A2A protocol (27,060)                     | `none`                                                                                                            | none                                                                         | not applicable                                                                                         | not applicable                                         | errors only for terminal tasks[^prior-study]                                                |
| Google ADK (22,806)                       | chain total of model calls in one invocation                                                                      | 500                                                                          | invocation context in memory                                                                           | each invocation, including a nested `AgentTool` run    | `LlmCallsLimitExceededError`[^adk]                                                          |
| AG2 (5,149)                               | turn count of automatic replies per sender                                                                        | 100 in the 0.9.9 line                                                        | agent object                                                                                           | a human reply                                          | chat stops[^prior-study]                                                                    |
| Codync (2,785)                            | chain total of lead rounds, pair rate between computers                                                           | local cap off, 8 when enabled. Remote: 8 handoffs, burst 5, then 1 per 2 min | hop count on the request, pair budget in receiver memory                                               | the user's own message                                 | refusal text, and a Continue button for the usage brake[^codync-rounds] [^codync-guard]     |
| OpenDuet (2,259)                          | depth, plus sends per run                                                                                         | depth 1, 3 per run                                                           | signed assertion for depth, queue for sends                                                            | new run                                                | refusal sentence[^openduet]                                                                 |
| Microsoft Agent Framework (467)           | turn count                                                                                                        | 100 super-steps, 50 autonomous turns per agent                               | runner object, kept across a checkpoint resume                                                         | fresh input. A handoff resets the 50                   | `WorkflowConvergenceException`, or a user request[^framework-runner] [^framework-handoff]   |
| OpenSuperBot, formerly OpenGrokBot (137)  | depth                                                                                                             | 2 hops                                                                       | turn dependencies                                                                                      | operator message                                       | refusal sentence[^prior-study]                                                              |
| OpenTeam (40)                             | turn count per channel round                                                                                      | 3 rounds, 10 turns, 3 messages per turn                                      | channel round rows                                                                                     | new round                                              | loop stops[^prior-study]                                                                    |

Four rows need detail that the table cannot hold:

- **Hermes.** `max_hops` has two meanings. In a channel, the receiver counts every admitted bot message of the conversation.[^hermes-guard] In Bot Mode, the envelope carries the hop of one path, and the receiver takes the larger of that value and its own count. A bot-started turn adds one hop per `message_agent` call. One call to many targets is one hop. A person's turn always sends at hop 1, whatever number of calls it makes.[^hermes-chain]
- **Codync.** Local chains have no default hop limit, and a user can enable one of 2 to 50 rounds. The count rises once per round of the lead bot, so ten requests in one turn cost one hop. The network guard still stops a chain between computers after 8 handoffs.[^codync-guard]
- **OpenClaw.** `sessions_send` returns one reply and starts no automatic answer. An agent continues by calling the tool again, and that explicit call has no count.[^openclaw-once] The channel guard is a separate mechanism.[^openclaw-pair]
- **oh-my-pi.** It has no bound inside one process. A receiver refuses the 21st message from one peer process inside ten minutes.[^omp-wake] A message that the sender marks as a progress note skips that budget.[^omp-progress]

## Bounds outside agent harnesses

| Protocol or platform        | Unit                                   | Default                                                                        | Counter location                                 | Failure it does not stop                                                                  |
| --------------------------- | -------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Automatic mail responses    | reply-once, plus a pair rate           | no response to an automatic message, one identical notice per sender in 7 days | `Auto-Submitted` header, responder's sender list | a responder that omits or ignores the header[^rfc3834]                                    |
| SMTP relay                  | depth                                  | reject at 100 or more `Received` fields                                        | the message                                      | a loop through a new message, or fan-out[^rfc5321]                                        |
| IPv4 TTL and IPv6 Hop Limit | depth                                  | 64 for IPv4, none stated in RFC 8200                                           | packet header                                    | traffic volume, because each packet has its own count[^rfc791] [^rfc1700] [^rfc8200]      |
| SIP                         | depth, later joined by a breadth share | `Max-Forwards` 70                                                              | request header                                   | exponential forking[^rfc3261] [^rfc5393]                                                  |
| HTTP                        | depth, for `TRACE` and `OPTIONS`       | none stated                                                                    | request header                                   | loops with other methods, whose recipients may ignore the field[^rfc9110]                 |
| Slack Bolt and discord.py   | `none`, or full bot exclusion          | Bolt skips only its own messages. discord.py commands skip every bot           | not a counter                                    | other bots under Bolt, and custom `on_message` handlers in discord.py[^bolt] [^discordpy] |

**Mail.** RFC 3834 marks each automatic response and tells responders not to answer a marked message. The mark is a property of one message, so no server keeps a chain count.[^rfc3834] RFC 5321 counts transit headers and asks for a large threshold, normally at least 100.[^rfc5321]

**IP.** Each forwarding module must reduce the TTL by at least one, and a value of zero destroys the packet.[^rfc791] IPv6 names the field Hop Limit and subtracts one per forwarding node.[^rfc8200] The counter bounds one packet's life. A reply is a new packet with a new TTL.

**SIP and HTTP.** RFC 3261 chose 70 so that no loop-free network would drop a request. The same text says a lower value needs a known topology.[^rfc3261] A forked request copies the remaining hop count to each branch. RFC 5393 records fewer than ten messages that could stimulate 2^71 messages. Its `Max-Breadth` value is divided among branches, limits only concurrent branches, and does not limit the lifetime total.[^rfc5393]

**Chat platforms.** Slack marks a bot's message with `bot_id`, and Bolt drops only the app's own messages.[^bolt] discord.py command dispatch returns early for every bot author.[^discordpy] Telegram bots normally receive no messages from other bots until bot-to-bot mode is enabled. Telegram documents that bot-to-bot messages can loop forever. It recommends rate limits per chat and per bot, plus a maximum depth globally and per pair. The quoted text is in the Hermes report.[^hermes-telegram]

## Reported failures

- **Depth, fan-out not stopped.** One `/code-review` produced 8, 42, 141, 416, and 270 agents at levels 1 to 5. The tree stopped at the configured level, after 877 agents. Report.[^claude-fan-out]
- **Depth, work cut.** A request, review, revision, and second review reached the Hermes cap of 4. A commenter saw three parallel specialists' answers spend a coordinator's cap before it could send its synthesis. Report.[^hermes-fan-in]
- **Chain total, work cut.** Codync leads that worked overnight stopped at 8 rounds until the user returned. The maintainers wrote that the limit "stopped legitimate work and bounded nothing a loop really costs". Source.[^codync-limits] A separate Claude Code total of 1,000 workflow agents counted cached replays after a resume, so resumed work reached the cap early. Report.[^claude-replay] An ADK user must raise the shared 500-call limit into the thousands for a 200-node fan-out, and one stuck agent can then spend hundreds of calls. Report.[^adk-shared]
- **Pair rate, loop not stopped.** Two OpenClaw bots looped at about 6 messages per minute under a limit of 20 per minute. Report.[^openclaw-slow] Claude Code documents that slow sessions can exchange thousands of messages. Vendor.[^claude-cross] Nine OpenClaw agents made 398 sends over 10 hours in cycles of three or more, under the retired per-pair turn counter. Report.[^openclaw-cycle]
- **Turn count, reset by a handoff.** A CrewAI user reported an infinite loop whenever `allow_delegation` was on, although each agent has an iteration limit. The report does not say whether the limit fired. Report.[^crewai-loop] Searches of the OpenAI Agents SDK, AutoGen, and LangGraph trackers found no comparable incident. In Agent Framework, a handoff resets the 50-turn counter, so only the 100-step workflow limit bounds two agents that hand off to each other. Source.[^framework-handoff] [^framework-runner]
- **Reply-once, new request cut.** Hermes dropped fresh requests in a channel because the same peer had already received an answer there. The key was the sender and channel, not the message being answered. Report.[^hermes-reply] No report was found of a loop made only of automatic answers after OpenClaw adopted its rule. The search covered `sessions_send` issues in its tracker.
- **None.** Two unguarded Hermes bots exchanged 132 messages after one human message. Report.[^hermes-telegram]

## Units against Stead's scenarios

`Bounded` means the unit puts a finite ceiling on the scenario. `Cut` means a limit below the scenario's size ends wanted work. `Unbounded` means the unit alone never stops it. Each grade applies one unit alone and derives from the round 1 rules and the cited behavior. Nothing was executed.

| Scenario                               | Depth                                                                                                                                 | Chain total                                                                            | Pair rate                                                                                | Turn count                                                                          | Reply-once                                                                                | None                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 20-round review, about 40 Runs         | `cut` below about 40, because each Run is one hop deeper[^hermes-fan-in]                                                              | `cut` below about 40, the same number as depth without branches[^codync-limits]        | `unbounded`, because long Runs stay under the window[^openclaw-slow]                     | `unbounded`, because each Run restarts the count[^langgraph]                        | `unbounded`, because each round is an explicit write[^openclaw-once]                      | `unbounded`, because nothing counts[^hermes-telegram] |
| 1 to 10 to 100 fan-out                 | `unbounded` in width, because all 110 writes fit in depth 2[^claude-fan-out]                                                          | `bounded`, and `cut` below 110 writes. Answers add to it if counted[^adk-shared]       | `unbounded`, because 110 pairs have separate budgets[^codync-guard]                      | `unbounded` across Runs, because each recipient has its own count[^openhands]       | `unbounded`, because first writes are not answers[^openclaw-once]                         | `unbounded`, because nothing counts[^codex-send]      |
| 300 writes from one Run to one Chat    | `unbounded`, because all share one depth. Hermes also counts sends of an agent-started turn, so there it is `cut` at 4[^hermes-chain] | `bounded` if it counts writes. `unbounded` if it counts Runs or rounds[^codync-limits] | `bounded` during a burst[^claude-cross]                                                  | `unbounded`, because one step can hold many calls[^openduet]                        | `unbounded`, because no write is an answer[^openclaw-once]                                | `unbounded`, because nothing counts[^codex-send]      |
| Chain through a job notice             | `bounded` if the notice Run inherits the count. `cut` early if every notice adds a hop[^hermes-wake]                                  | `bounded` if the notice Run inherits the chain id[^codync-limits]                      | `unbounded`, because a notice has no pair and waiting refills the window[^openclaw-slow] | `unbounded`, because the notice starts a new Run[^langgraph]                        | `unbounded`, because the notice Run can still write[^openclaw-once]                       | `unbounded`, because nothing counts[^codex-send]      |
| Write steered into an owner's live Run | `unbounded` if set only at Run start, because the live Run keeps the owner's depth[^hermes-steer]                                     | `unbounded` if it counts Runs. `bounded` if it counts writes at admission[^omp-wake]   | `bounded` for fast senders, `unbounded` for slow ones[^omp-wake] [^claude-cross]         | `bounded` for that Run, but steers and the owner's work share the count[^openhands] | `unbounded`, because the owner's Run answers no writer and may write back[^openclaw-send] | `unbounded`, because nothing counts[^codex-send]      |

Systems treat the last row as follows:

- **Hermes** sets the chain count only when a turn starts. A person's steer therefore does not reset it.[^hermes-steer] Its `message_agent` delivery waits for the running turn to finish, so a peer message does not steer there.[^hermes-docs]
- **Claude Code** reads a peer message between tool calls of an active turn. Its documentation applies the sender rate limit without a separate rule for active turns.[^claude-cross]
- **oh-my-pi** injects a message into a streaming session with no count inside one process.[^omp-bridge] Between processes, the receiver spends the wake budget before delivery, so a steer and a wake cost the same.[^omp-wake] A progress note costs nothing.[^omp-progress]
- **Codex** `send_input` submits the input and records the root turn id. It checks no message count.[^codex-send]
- **OpenClaw** joins a busy target's run by default and returns `steered`. The `sessions_send` documentation gives no count.[^openclaw-send]

## Where the counter lives

| Location                           | Process restart                                                                                                                                                        | Durable resume                                                                                                                             | What it cannot see   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| Host-written field on the message  | kept if the message is stored. OpenDuet's signed depth is correct on any server instance[^openduet]                                                                    | kept with the message                                                                                                                      | sibling branches     |
| Persisted state for a run or chain | kept. The OpenAI SDK saves the turn count[^openai-state]                                                                                                               | varies. Agent Framework normally keeps the count after a checkpoint, and LangGraph grants a full new limit[^framework-runner] [^langgraph] | work outside the key |
| Process memory                     | lost. This covers Hermes' own count, OpenClaw's pair map, Codync's pair budget, and oh-my-pi's wake budget[^hermes-chain] [^openclaw-pair] [^codync-guard] [^omp-wake] | lost if another process resumes                                                                                                            | other processes      |

Hermes combines the first and last rows. After a restart, an incoming envelope restores the path's hop number, but the receiver's own count and duplicate list are gone.[^hermes-chain] A persisted total can fail the other way, as the Claude Code replay report shows.[^claude-replay] A shared count also needs one atomic check and write. OpenDuet records that five parallel calls passed a cap of three when the count was read first.[^openduet]

## Unverified

- No upstream system was run. Issue reports, including token and message totals, are the reporters' claims. ADK's count is a private in-memory attribute, and its durable resume was not traced.
- Claude Code publishes no unit or number for its long-exchange pause and long-chain cutoff. The documentation page is live and has no version pin of its own.
- Letta (25,809 stars) has retired its server repository. A path and keyword search of `letta-ai/letta-code` (4,063 stars) at `77edd103` found no agent-message bound, but its message tools were not read in full.
- The Slack and Discord rows describe client libraries. No platform page was found that states a default for bot loops.
- Five frameworks with only a per-run turn count are not in the table. They are Agno (43,602 stars, 10 iterations, `9e592534`), smolagents (30,962 stars, 20 steps, `536e43b8`), Mastra (30,358, 1 network iteration, `594fdbf3`), Semantic Kernel (28,907, 99 iterations, `f63e0ed8`), and CAMEL (18,160, 20 turns, `7e3ff3b4`).
- CrewAI, OpenCode, AutoGen, A2A, AG2, OpenSuperBot, and OpenTeam rows rely on the earlier study. Their star counts were refreshed.

[^prior-study]: [Earlier study: how agent systems bound message loops](https://github.com/usestead/stead/blob/aac6365697aa5de5c15d4c226a3e5b976a90e58e/research/loop-bounds/hop-bound-research.md)

[^hermes-chain]: [Hermes Agent: Bot Mode chain gate](https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/agent/bot_chain.py#L1-L178)

[^hermes-guard]: [Hermes Agent: gateway bot loop guard](https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/gateway/bot_loop_guard.py#L1-L243)

[^hermes-docs]: [Hermes Agent: Bot Mode messages and exchange limits](https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/apps/docs/content/en/user-guide/bot-mode.md#L198-L204)

[^hermes-wake]: [Hermes issue 167952: a background wake counts as a hop](https://github.com/NousResearch/hermes-agent/issues/167952)

[^hermes-steer]: [Hermes issue 167953: a steer does not end the hop count](https://github.com/NousResearch/hermes-agent/issues/167953)

[^hermes-fan-in]: [Hermes issue 159446: refused review, and fan-in replies that spend the cap](https://github.com/NousResearch/hermes-agent/issues/159446#issuecomment-7249566112)

[^hermes-reply]: [Hermes issue 161405: a new ask dropped as a reply to a reply](https://github.com/NousResearch/hermes-agent/issues/161405)

[^hermes-telegram]: [Hermes issue 91481: 132 messages between two unguarded bots](https://github.com/NousResearch/hermes-agent/issues/91481)

[^openclaw-send]: [OpenClaw: sessions_send modes and results](https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/docs/concepts/session-tool.md#L325-L392)

[^openclaw-once]: [OpenClaw pull request 162227: deliver a peer's reply once](https://github.com/openclaw/openclaw/pull/162227)

[^openclaw-pair]: [OpenClaw: pair loop guard runtime](https://github.com/openclaw/openclaw/blob/2f63aa225835277886f6a545d69978d58932a240/src/plugin-sdk/pair-loop-guard-runtime.ts#L58-L190)

[^openclaw-cycle]: [OpenClaw issue 37842: cycles of three agents bypass a pair counter](https://github.com/openclaw/openclaw/issues/37842)

[^openclaw-slow]: [OpenClaw issue 200055: a loop slower than the pair window](https://github.com/openclaw/openclaw/issues/200055)

[^claude-cross]: [Claude Code v2.1.357 documentation: cross-session messaging limits](https://code.claude.com/docs/en/cross-session-messaging#limitations)

[^claude-fan-out]: [Claude Code issue 77361: 877 agents under a five-level depth limit](https://github.com/anthropics/claude-code/issues/77361)

[^claude-replay]: [Claude Code issue 103316: replayed calls spend the workflow total](https://github.com/anthropics/claude-code/issues/103316)

[^codex-send]: [Codex CLI: send_input handler](https://github.com/openai/codex/blob/c0b7c8fdf612027e34882661609362ea20bf42a6/codex-rs/core/src/tools/handlers/multi_agents/send_input.rs#L34-L163)

[^omp-wake]: [oh-my-pi: per-peer wake budget](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/irc/mesh-link.ts#L31-L74)

[^omp-progress]: [oh-my-pi: a progress note skips the wake budget](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/irc/mesh-link.ts#L335-L343)

[^omp-bridge]: [oh-my-pi: delivery into a streaming or idle session](https://github.com/can1357/oh-my-pi/blob/d9e4c21738b0da0a2dde24d51698c006df991577/packages/coding-agent/src/session/irc-bridge.ts#L214-L334)

[^openhands]: [OpenHands SDK: iteration limit of a delegated task](https://github.com/OpenHands/software-agent-sdk/blob/e463c498dae8d12e183b221efa39d0b2d140d67a/openhands-tools/openhands/tools/task/manager.py#L267-L303)

[^metagpt]: [MetaGPT: team rounds and investment](https://github.com/FoundationAgents/MetaGPT/blob/11cdf466d042aece04fc6cfd13b28e1a70341b1f/metagpt/team.py#L92-L140)

[^langgraph]: [LangGraph: step limit computed on resume](https://github.com/langchain-ai/langgraph/blob/2d0dc8c66c5b11e74e58dbe7fa01a09b28158d26/libs/langgraph/langgraph/pregel/_loop.py#L1972-L1982)

[^chatdev]: [ChatDev: cycle execution limits](https://github.com/OpenBMB/ChatDev/blob/464a681ba7bda869db97a50c5fa707c9a0fb57a0/docs/user_guide/en/execution_logic.md#L109-L120)

[^openai-state]: [OpenAI Agents SDK: serialized turn count](https://github.com/openai/openai-agents-python/blob/f0a2af8585223d350a2d730e19042a24aac8c94c/src/agents/run_state.py#L1153-L1156)

[^adk]: [Google ADK: model call ceiling of a nested agent](https://github.com/google/adk-python/blob/3a4b783ab83b2f9a549faae62718694ddc9227cc/src/google/adk/tools/agent_tool.py#L409-L414)

[^codync-rounds]: [Codync: bot collaboration limits](https://github.com/leepokai/Codync/blob/34daa9c40752b839b3aaf1b5d930c03b557e457e/docs/features/bot-collaboration.md#L87-L91)

[^codync-limits]: [Codync: bot messaging limits and the removed hop limit](https://github.com/leepokai/Codync/blob/34daa9c40752b839b3aaf1b5d930c03b557e457e/docs/plans/bot-messaging-limits.md#L28-L145)

[^codync-guard]: [Codync: network guard](https://github.com/leepokai/Codync/blob/34daa9c40752b839b3aaf1b5d930c03b557e457e/host/crates/network/src/guard.rs#L1-L69)

[^openduet]: [OpenDuet: handoff depth and per-run caps](https://github.com/CopilotKit/OpenDuet/blob/3aa593b4fd50c04d1b4407fef884be22256deb9f/openbot/server/src/agents/handoff.ts#L154-L181)

[^framework-handoff]: [Microsoft Agent Framework: handoff turn counter](https://github.com/microsoft/agent-framework/blob/7e23e3f1c7e8ef2f19169da71cc72cba02974731/python/packages/orchestrations/agent_framework_orchestrations/_handoff.py#L470-L501)

[^framework-runner]: [Microsoft Agent Framework: workflow iteration limit](https://github.com/microsoft/agent-framework/blob/7e23e3f1c7e8ef2f19169da71cc72cba02974731/python/packages/core/agent_framework/_workflows/_runner.py#L97-L187)

[^crewai-loop]: [CrewAI issue 330: infinite loop with allow_delegation](https://github.com/crewAIInc/crewAI/issues/330)

[^adk-shared]: [Google ADK issue 8053: one shared call limit across a large fan-out](https://github.com/google/adk-python/issues/8053)

[^rfc3834]: [RFC 3834: when not to send automatic responses](https://www.rfc-editor.org/rfc/rfc3834.html#section-2)

[^rfc5321]: [RFC 5321: loop detection](https://www.rfc-editor.org/rfc/rfc5321.html#section-6.3)

[^rfc791]: [RFC 791: Time to Live](https://www.rfc-editor.org/rfc/rfc791.html#section-3.1)

[^rfc8200]: [RFC 8200: IPv6 Hop Limit](https://www.rfc-editor.org/rfc/rfc8200.html#section-3)

[^rfc1700]: [RFC 1700: IP Time to Live parameter](https://www.rfc-editor.org/rfc/rfc1700.html)

[^rfc3261]: [RFC 3261: Max-Forwards](https://www.rfc-editor.org/rfc/rfc3261.html#section-8.1.1.6)

[^rfc5393]: [RFC 5393: amplification in SIP forking proxies](https://www.rfc-editor.org/rfc/rfc5393.html#section-1)

[^rfc9110]: [RFC 9110: Max-Forwards](https://www.rfc-editor.org/rfc/rfc9110.html#section-7.6.2)

[^bolt]: [Slack Bolt for JavaScript: ignoreSelf middleware](https://github.com/slackapi/bolt-js/blob/2b56f7db2450fa300d99dc8df0b5ad3efc3e1d6a/src/middleware/builtin.ts#L322-L350)

[^discordpy]: [discord.py: process_commands](https://github.com/Rapptz/discord.py/blob/f21785ac6ba3df7131be4a8ba4d279bf5f72bd61/discord/ext/commands/bot.py)
