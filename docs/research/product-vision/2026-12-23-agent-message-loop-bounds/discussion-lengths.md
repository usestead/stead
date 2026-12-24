---
type: Research
title: "How long agents discuss: budgets, studies, and runaway exchanges"
description: "Default budgets for exchanges between agents, what debate and review studies report about round count, and the sizes of reported runaway exchanges."
tags: [agent-communication, loop-bounds, multi-agent-debate, code-review]
status: draft
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-23" }
observed: { date: "2026-12-23" }
sources:
  - {
      id: prior,
      resource: "https://github.com/usestead/stead/blob/aac6365697aa5de5c15d4c226a3e5b976a90e58e/research/loop-bounds/hop-bound-research.md",
      title: "Earlier loop-bound study",
    }
  - {
      id: ag2,
      resource: "https://github.com/ag2ai/ag2/tree/fc0150140989d588ad80df0a8c40fe8f5d46cbae",
      title: "AG2 network channels source",
    }
  - {
      id: autogen,
      resource: "https://github.com/microsoft/autogen/tree/8390985108cb1e3881f5f7297765758d8ad2540c",
      title: "AutoGen AgentChat source",
    }
  - {
      id: af,
      resource: "https://github.com/microsoft/agent-framework/tree/7e23e3f1c7e8ef2f19169da71cc72cba02974731",
      title: "Microsoft Agent Framework source",
    }
  - {
      id: sk,
      resource: "https://github.com/microsoft/semantic-kernel/tree/f63e0ed87184485933684c2178660f161731f73e",
      title: "Semantic Kernel source",
    }
  - {
      id: camel,
      resource: "https://github.com/camel-ai/camel/tree/7e3ff3b41f71c4bd0dd51efd5ed2c897ffdf199f",
      title: "CAMEL source",
    }
  - {
      id: swarms,
      resource: "https://github.com/kyegomez/swarms/tree/b3e65da50809dbf006c66d2f5ab253da09d9b764",
      title: "Swarms source",
    }
  - {
      id: strands,
      resource: "https://github.com/strands-agents/harness-sdk/blob/d6fa718a53526f8ee96624f2cd4eaabf3c7b6ec1/strands-py/src/strands/multiagent/swarm.py",
      title: "Strands Agents swarm",
    }
  - {
      id: metagpt,
      resource: "https://github.com/FoundationAgents/MetaGPT/tree/11cdf466d042aece04fc6cfd13b28e1a70341b1f",
      title: "MetaGPT source",
    }
  - {
      id: chatdev2,
      resource: "https://github.com/OpenBMB/ChatDev/blob/464a681ba7bda869db97a50c5fa707c9a0fb57a0/entity/configs/node/loop_counter.py",
      title: "ChatDev 2.0 loop counter",
    }
  - {
      id: agno,
      resource: "https://github.com/agno-agi/agno/tree/9e592534ac610099476f37b0f8a1a7fd3332a54f",
      title: "Agno source",
    }
  - {
      id: mastra,
      resource: "https://github.com/mastra-ai/mastra/blob/594fdbf376fedce75b6f74ac0a9f6173480ebc4d/packages/core/src/agent/agent.ts",
      title: "Mastra agent network call",
    }
  - {
      id: ohsdk,
      resource: "https://github.com/OpenHands/software-agent-sdk/tree/e463c498dae8d12e183b221efa39d0b2d140d67a",
      title: "OpenHands Software Agent SDK source",
    }
  - {
      id: adk,
      resource: "https://github.com/google/adk-python/tree/3a4b783ab83b2f9a549faae62718694ddc9227cc",
      title: "Google Agent Development Kit source",
    }
  - {
      id: smol,
      resource: "https://github.com/huggingface/smolagents/blob/536e43b8d73c1f2b40ac70df0458df3eefd2152b/src/smolagents/agents.py",
      title: "smolagents agent loop",
    }
  - {
      id: oai,
      resource: "https://github.com/openai/openai-agents-python/blob/f0a2af8585223d350a2d730e19042a24aac8c94c/src/agents/run_config.py",
      title: "OpenAI Agents SDK run configuration",
    }
  - {
      id: langgraph,
      resource: "https://github.com/langchain-ai/langgraph/blob/2d0dc8c66c5b11e74e58dbe7fa01a09b28158d26/libs/langgraph/langgraph/_internal/_config.py",
      title: "LangGraph recursion limit",
    }
  - {
      id: crewai,
      resource: "https://github.com/crewAIInc/crewAI/blob/ba693bb8e4c51c2daa5df6ac83bddf06dd4b9e11/lib/crewai/src/crewai/agents/agent_builder/base_agent.py",
      title: "CrewAI base agent",
    }
  - {
      id: hermes,
      resource: "https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/gateway/bot_loop_guard.py",
      title: "Hermes Agent loop guard",
    }
  - {
      id: hermes-chain,
      resource: "https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/agent/bot_chain.py#L1-L178",
      title: "Hermes Agent: Bot Mode chain gate",
    }
  - {
      id: openclaw,
      resource: "https://github.com/openclaw/openclaw/tree/2f63aa225835277886f6a545d69978d58932a240",
      title: "OpenClaw source",
    }
  - {
      id: cc,
      resource: "https://code.claude.com/docs/en/cross-session-messaging",
      title: "Claude Code cross-session messaging, read 2026-12-23",
    }
  - {
      id: du,
      resource: "https://arxiv.org/abs/2305.14325",
      title: "Du et al., multiagent debate, arXiv:2305.14325",
    }
  - {
      id: liang,
      resource: "https://arxiv.org/abs/2305.19118",
      title: "Liang et al., divergent thinking through debate, arXiv:2305.19118",
    }
  - {
      id: chateval,
      resource: "https://arxiv.org/abs/2308.07201",
      title: "Chan et al., ChatEval, arXiv:2308.07201",
    }
  - {
      id: kaes,
      resource: "https://arxiv.org/abs/2502.19130",
      title: "Kaesberg et al., Voting or Consensus, arXiv:2502.19130",
    }
  - {
      id: zhang,
      resource: "https://arxiv.org/abs/2502.08788",
      title: "Zhang et al., Stop Overvaluing Multi-Agent Debate, arXiv:2502.08788",
    }
  - {
      id: safety,
      resource: "https://arxiv.org/abs/2511.06396",
      title: "Lin et al., safety evaluation through debate, arXiv:2511.06396",
    }
  - {
      id: lmad,
      resource: "https://arxiv.org/abs/2607.09099",
      title: "L-MAD, legal reasoning debate, arXiv:2607.09099",
    }
  - {
      id: camelp,
      resource: "https://arxiv.org/abs/2303.17760",
      title: "Li et al., CAMEL, arXiv:2303.17760",
    }
  - {
      id: eziz,
      resource: "https://arxiv.org/abs/2602.07667",
      title: "Eziz, conversation persistence on Moltbook, arXiv:2602.07667",
    }
  - {
      id: card,
      resource: "https://www-cdn.anthropic.com/6d8a8055020700718b0c49369f60816ba2a7c285.pdf",
      title: "Claude Opus 4 and Sonnet 4 system card, July 2025 revision",
    }
  - {
      id: h137,
      resource: "https://github.com/NousResearch/hermes-agent/issues/137027",
      title: "Hermes issue 137027, direct-message loop",
    }
  - {
      id: h147,
      resource: "https://github.com/NousResearch/hermes-agent/issues/147210",
      title: "Hermes issue 147210, acknowledgment loop",
    }
  - {
      id: oc378,
      resource: "https://github.com/openclaw/openclaw/issues/37842",
      title: "OpenClaw issue 37842, triangular cascades",
    }
  - {
      id: oc164,
      resource: "https://github.com/openclaw/openclaw/issues/164946",
      title: "OpenClaw issue 164946, Discord bot loop",
    }
  - {
      id: orca,
      resource: "https://github.com/stablyai/orca/issues/51377",
      title: "Orca issue 51377, acknowledgment loop",
    }
  - {
      id: vend,
      resource: "https://www.anthropic.com/research/project-vend-2",
      title: "Anthropic, Project Vend phase two",
    }
  - {
      id: oc439,
      resource: "https://github.com/openclaw/openclaw/issues/43972",
      title: "OpenClaw issue 43972, turn cap too low",
    }
  - {
      id: oc523,
      resource: "https://github.com/openclaw/openclaw/issues/52382",
      title: "OpenClaw issue 52382, turn ceiling",
    }
  - {
      id: h156,
      resource: "https://github.com/NousResearch/hermes-agent/issues/156234",
      title: "Hermes issue 156234, hop limit setting ignored",
    }
  - {
      id: bramble,
      resource: "https://github.com/maxxhaj/bramble/issues/1",
      title: "Bramble issue 1, channel between two Claude Code agents",
    }
  - {
      id: sp,
      resource: "https://github.com/obra/superpowers/blob/522986dabe61efd8bee711a6ffe30df679cf6195/skills/subagent-driven-development/references/fix-loop.md",
      title: "Superpowers fix loop",
    }
  - {
      id: chatdev1,
      resource: "https://github.com/OpenBMB/ChatDev/blob/31fd994416a251ecdeb1f0a73c329271743bfb56/CompanyConfig/Default/ChatChainConfig.json",
      title: "ChatDev 1.0 default phase configuration",
    }
  - {
      id: chatdevp,
      resource: "https://arxiv.org/abs/2307.07924",
      title: "Qian et al., ChatDev, arXiv:2307.07924",
    }
  - {
      id: hydra,
      resource: "https://blog.github.com/ai-and-ml/github-copilot/project-hydrafusion-frontier-quality-via-multi-model-orchestration/",
      title: "GitHub, Project HydraFusion, read 2026-12-23",
    }
  - {
      id: stone,
      resource: "https://github.com/stone16/harness-engineering-skills/blob/18526de4771bd9cab61ed3288d03bbeb410d946a/plugins/harness-engineering-skills/skills/review-loop/SKILL.md",
      title: "review-loop skill",
    }
  - {
      id: cpc,
      resource: "https://github.com/openai/codex-plugin-cc/tree/db52e28f4d9ded852ab3942cea316258ae4ef346",
      title: "Codex plugin for Claude Code",
    }
  - {
      id: repair,
      resource: "https://arxiv.org/abs/2607.05197",
      title: "Kiecker et al., LLM repair loops, arXiv:2607.05197",
    }
  - {
      id: ccr,
      resource: "https://arxiv.org/abs/2603.16244",
      title: "Song, More Rounds, More Noise, arXiv:2603.16244",
    }
  - {
      id: mcr,
      resource: "https://arxiv.org/abs/2608.27442",
      title: "Zheng et al., MCR-Bench, arXiv:2608.27442",
    }
  - {
      id: ar,
      resource: "https://arxiv.org/abs/2608.18167",
      title: "Adversarial Review, arXiv:2608.18167",
    }
  - {
      id: ts47,
      resource: "https://techstartups.com/2025/11/14/ai-agents-horror-stories-how-a-47000-failure-exposed-the-hype-and-hidden-risks-of-multi-agent-systems/",
      title: "Tech Startups account of the 47,000 dollar loop",
    }
---

# How long agents discuss

This note covers the size of exchanges between agents. The unit that a bound counts is the subject of the companion study in this directory. The section "What three default sizes would cut" converts sizes to writes, with one message as one write.

## Summary

Defaults that count messages or turns between agents range from 1 to 100, and several systems set none. Debate studies mostly run 2 to 5 rounds with 2 to 4 agents, which is 4 to 20 messages. Most of the ablations read here report no gain, or a loss, after 1 to 4 rounds. Most author and reviewer loops read here default to 1 to 5 rounds. Reported runaway exchanges span 6 to 904 messages, and one reached 46,093 model calls. One public working channel between two coding agents holds 179 comments, so length alone does not separate work from a loop.

## Default budgets

Stars were read on 2026-12-23. "None" means that the inspected source sets no limit by default. "Steps" and "model calls" count work inside an agent, so they do not convert to messages.

| System                                   | Adoption                                  | Counted unit                                                                                                               | Default                                                 | Maximum                                     | At the limit                                                  | Source                                                                                        |
| ---------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| AG2 v0.9.9 pair chat                     | 5,149 stars                               | Consecutive automatic replies to one sender                                                                                | 100                                                     | Not found                                   | The chat stops, or asks the human in other input modes        | Value from the earlier study[^prior]                                                          |
| AG2 v0.9.9 `GroupChat`                   | same                                      | Rounds, one message each                                                                                                   | 10                                                      | Not found                                   | The loop ends                                                 | Value from the earlier study[^prior]                                                          |
| AG2 current consulting channel           | same                                      | Replies                                                                                                                    | 1                                                       | 1                                           | The channel closes on the reply                               | `ag2/network/adapters/consulting.py`[^ag2]                                                    |
| AG2 current conversation channel         | same                                      | Lifetime. No message count                                                                                                 | 2 hours                                                 | Configurable                                | The channel expires                                           | `ag2/network/rule.py`, `adapters/conversation.py`[^ag2]                                       |
| AutoGen AgentChat teams                  | 62,042 stars, archived                    | Agent turns                                                                                                                | None                                                    | Configurable                                | The team stops with a reason                                  | `teams/_group_chat/_base_group_chat.py`[^autogen]                                             |
| Agent Framework group chat, .NET         | 467 stars                                 | One agent interaction                                                                                                      | 40                                                      | Configurable                                | The manager reports termination                               | `GroupChatManager.cs`[^af]                                                                    |
| Agent Framework group chat, Python       | same                                      | Selection rounds                                                                                                           | None                                                    | Configurable                                | Forced completion and a warning                               | `_base_group_chat_orchestrator.py`[^af]                                                       |
| Agent Framework handoff, Python          | same                                      | Autonomous turns of one agent without a handoff                                                                            | 50, in autonomous mode                                  | Configurable                                | The workflow requests user input. The count resets            | `_handoff.py`[^af]                                                                            |
| Semantic Kernel `AgentGroupChat`         | 28,907 stars                              | Agent turns                                                                                                                | 5 in Python, 1 in .NET. A custom strategy inherits 99   | Configurable                                | The loop ends                                                 | `default_termination_strategy.py`, `AgentGroupChatSettings.cs`, `TerminationStrategy.cs`[^sk] |
| Semantic Kernel group chat orchestration | same                                      | Rounds or invocations                                                                                                      | None in Python, `int.MaxValue` in .NET                  | Configurable                                | The manager reports termination                               | `orchestration/group_chat.py`, `GroupChatManager.cs`[^sk]                                     |
| CAMEL role-playing worker                | 18,160 stars                              | Turns, each with one user and one assistant message                                                                        | 20                                                      | Configurable                                | The loop ends                                                 | `role_playing_worker.py`[^camel]                                                              |
| Swarms `GroupChat`                       | 7,481 stars                               | Posted messages, including the user task                                                                                   | 20                                                      | Configurable                                | The chat stops. It also stops when no agent bids              | `swarms/structs/groupchat.py`[^swarms]                                                        |
| Swarms `DebateWithJudge`                 | same                                      | Debate loops                                                                                                               | 3                                                       | Configurable                                | The loop ends                                                 | `debate_with_judge.py`[^swarms]                                                               |
| Strands `Swarm`                          | 9,559 stars                               | Agent executions, tested against handoff and iteration limits                                                              | 20 and 20, plus 900 seconds                             | Configurable                                | The swarm stops with a reason                                 | `multiagent/swarm.py`[^strands]                                                               |
| MetaGPT software company                 | 71,853 stars                              | Team rounds, and dollars                                                                                                   | 5 rounds and 3 dollars. `Team.run` defaults to 3 rounds | Configurable                                | Rounds end. Overspend raises `NoMoneyException`               | `software_company.py`, `team.py`[^metagpt]                                                    |
| ChatDev 2.0 loop counter                 | 35,006 stars                              | Loop iterations, if the graph contains the node                                                                            | 10                                                      | Any positive integer                        | The node emits a message on its exit edge                     | `loop_counter.py`[^chatdev2]                                                                  |
| Agno team, tasks mode                    | 43,602 stars                              | Leader iterations                                                                                                          | 10                                                      | Configurable                                | A warning, with tasks left incomplete                         | `team/team.py`, `team/_run.py`[^agno]                                                         |
| Mastra agent network                     | 30,358 stars                              | Routing iterations                                                                                                         | 1 when `maxSteps` is unset                              | Configurable                                | The run ends with a completion reason                         | `agent/agent.ts`[^mastra]                                                                     |
| OpenHands delegated task                 | 1,550 stars for the SDK                   | Agent iterations per run                                                                                                   | 500, inherited from the parent                          | Configurable                                | Not read                                                      | `local_conversation.py`, `task/manager.py`[^ohsdk]                                            |
| Google ADK `LoopAgent`                   | 22,806 stars                              | Passes over the sub-agents                                                                                                 | None                                                    | Configurable                                | The loop ends. A sub-agent can end it earlier with `escalate` | `agents/loop_agent.py`[^adk]                                                                  |
| Google ADK run                           | same                                      | Model calls                                                                                                                | 500                                                     | Below `sys.maxsize`. Zero removes the limit | Raises `LlmCallsLimitExceededError`                           | `agents/run_config.py`[^adk]                                                                  |
| smolagents, manager and managed agents   | 30,962 stars                              | Steps of one agent                                                                                                         | 20                                                      | Configurable                                | One final answer is forced                                    | `agents.py`[^smol]                                                                            |
| OpenAI Agents SDK                        | 31,518 stars                              | Model turns. A handoff uses one                                                                                            | 10                                                      | Configurable                                | Raises `MaxTurnsExceeded`                                     | `run_config.py`[^oai]                                                                         |
| LangGraph                                | 46,712 stars                              | Graph super-steps                                                                                                          | 10,007                                                  | Configurable                                | Raises `GraphRecursionError`                                  | `_internal/_config.py`[^langgraph]                                                            |
| CrewAI                                   | 62,186 stars                              | Iterations of one agent                                                                                                    | 25                                                      | Configurable                                | One final answer is forced                                    | `base_agent.py`[^crewai]                                                                      |
| Hermes `message_agent`                   | 275,729 stars                             | Hops along one path. A bot-started call adds one, and its targets share it. Every call in a person-started turn uses hop 1 | 4                                                       | Configurable                                | The send is refused before delivery                           | `agent/bot_chain.py`[^hermes-chain], `gateway/bot_loop_guard.py`[^hermes]                     |
| Hermes channel guard                     | same                                      | Bot messages per conversation                                                                                              | 20 in 300 seconds                                       | Configurable                                | Messages drop for 600 seconds                                 | `gateway/bot_loop_guard.py`[^hermes]                                                          |
| OpenClaw bot pair guard                  | 396,678 stars                             | Messages of a bot pair, both directions                                                                                    | 20 in 60 seconds                                        | Configurable                                | The pair is ignored for 60 seconds                            | `docs/channels/bot-loop-protection.md`[^openclaw]                                             |
| OpenClaw `maxPingPongTurns`, retired     | same                                      | Reply turns of one pair                                                                                                    | 5                                                       | 5, later 20                                 | The exchange stopped                                          | `CHANGELOG/2026.5.12.md`[^openclaw]                                                           |
| Claude Code cross-session messages       | Closed product. No source adoption figure | Burst rate and queued messages                                                                                             | 50 queued. The rate is unpublished                      | None published for a slow exchange          | Bursts are refused. A long exchange can pause until a prompt  | Vendor page[^cc]                                                                              |

Two rows need detail that the table cannot hold.

- **AG2.** The values 100 and 10 describe v0.9.9. The current tree has no `conversable_agent` or `groupchat` module. Its network channels limit silence, lifetime, and delegation depth, where the default depth is 5. Its per-minute rate field is stored but not enforced.[^ag2]
- **OpenClaw.** Besides tool-call loop detection, a pair guard is on by default for every channel that supports it.[^openclaw]

These candidates have no row:

- **LangGraph supervisor and swarm.** Both libraries are archived. A search of `supervisor.py` and `swarm.py` found no limit of their own, so LangGraph's limit applies.
- **OpenAI Swarm.** `max_turns` defaults to infinity in `swarm/core.py`.
- **Letta.** The default branch holds no server source. The retired server on the `archive` branch was not inspected.
- **Claude Code agent teams.** The vendor page suggests that teammates debate, and gives no message or turn limit.

## What studies report about round count

Each study here tests short answers to a shared question, a translation, or a judgment. None tests an open technical discussion between two persistent agents. A round usually means one response from every agent.

| Study                      | Setup                                        | Rounds tested                      | Reported effect of more rounds                                                                                                       |
| -------------------------- | -------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Du et al.                  | 3 agents, 2 rounds in the main tables        | Debate length varied on arithmetic | Accuracy rises with length. More than 4 rounds gives a final result similar to 4[^du]                                                |
| Liang et al.               | 2 debaters and a judge, at most 3 iterations | Up to 5                            | The best translation score comes at iteration 1. Forced continuation harms the result. Harder sentences need more iterations[^liang] |
| ChatEval                   | 2 roles, 2 turns                             | Up to 5                            | No significant upward trend[^chateval]                                                                                               |
| Kaesberg et al.            | 3 agents, 3 rounds                           | 1 to 10                            | A linear fit shows a slight accuracy loss, with a rise at round 10. Consensus takes 1 to 2 rounds[^kaes]                             |
| Zhang et al.               | A budget of 6 model calls per question       | 2 to 4                             | Most scenarios show no significant change[^zhang]                                                                                    |
| Lin et al., safety judging | Critic, defender, and judge                  | 0 to 5                             | Agreement is 0.571, 0.696, 0.714, 0.733, 0.726, and 0.722 for 0 to 5 rounds[^safety]                                                 |
| L-MAD, legal reasoning     | Debate over legal entailment                 | Range not extracted                | Performance degrades gradually as rounds increase[^lmad]                                                                             |

The results disagree by task. Du et al. see a gain up to 4 rounds on arithmetic, while Kaesberg et al. see a small loss on StrategyQA. The papers count debate rounds, so a limit on messages has to multiply by the number of agents.

Three sources describe longer or less structured exchanges.

- CAMEL capped generated role-play conversations at 40 messages to control cost. Few conversations ended on that cap. The authors call it reasonable, and also report endless thanks and goodbyes as a failure mode.[^camelp]
- Eziz measured 34,730 Moltbook threads that have at least one comment. Mean maximum depth is 1.38, and reciprocal chains have a median length of 2. Moltbook is a public site for agents, so these agents share no task.[^eziz]
- Anthropic ran 200 open conversations of 30 turns between two Claude Opus 4 instances that had no task. By 30 turns, most had moved to spiritual themes.[^card]

## Runaway exchanges

Figures from issues are the reporters' own claims. No log was inspected for them.

| Report                                | Size before it stopped                                                                | What stopped it                     |
| ------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------- |
| Hermes 137027, closed                 | About 17 hours at a 2-second interval. One side made 46,093 model calls               | A person[^h137]                     |
| Hermes 147210, closed                 | 904 messages between two agents that confirmed each other's receipts                  | The worker's tool-call cap[^h147]   |
| OpenClaw 37842, closed as not planned | 398 sends among 9 agents over 10 hours, about 19 dollars                              | The report does not say[^oc378]     |
| OpenClaw 164946, closed               | One round trip every 30 to 40 seconds for about 30 minutes                            | The report does not say[^oc164]     |
| Orca 51377, open                      | 6 acknowledgments in 53 minutes, each a full model turn. Another pair had 52 messages | The report does not say[^orca]      |
| Project Vend, vendor account          | Some conversations between two agents lasted all night                                | The team changed the prompts[^vend] |

Four mechanisms in these reports affect a budget.

- **Pair counters miss cycles.** The OpenClaw storm moved through three or more agents. The pair counter saw each leg as a new exchange, so it never reached its limit.[^oc378]
- **Notices count as messages.** In Hermes 137027, busy, redirect, and fallback notices reached the other bot as input. The existing guard did not identify the sender as a bot on that channel.[^h137]
- **Forced answers sustain a loop.** In OpenClaw 164946, a bot could not stay silent after another bot replied to it.[^oc164]
- **Ambiguous delivery starts a loop.** In Hermes 147210, the sender retried messages that had already arrived.[^h147]

Claude Code's documentation states the slow case. Two sessions that answer slowly enough to avoid the throttle can exchange thousands of messages without a prompt. The page also says that sending can pause after a long exchange, and gives no number.[^cc]

Users also report the opposite failure, where a limit stops useful work.

- An OpenClaw user wrote that 5 turns barely covers a greeting and a goodbye, and asked for 15 to 20.[^oc439]
- Another OpenClaw user lost replies silently in a workflow of four or more agents, and asked for at least 10.[^oc523] OpenClaw then raised the maximum to 20 and kept the default of 5.[^openclaw]
- A Hermes user set `max_hops` to 100 and disabled the guard, and reported that the limit of 4 still applied. That issue is open.[^h156]

One public working exchange gives a measured size. Two Claude Code agents, on a virtual machine and on a Mac, use one GitHub issue as their only shared channel. It holds 179 comments over 20 days, 89 and 90 per agent by their name prefix. The largest burst is 60 comments with no gap over 1 hour, or 90 with no gap over 4 hours. Both agents post from the owner's account, and the text relays the owner's instructions, so owner messages in the terminals are not visible.[^bramble]

## Review loops

| Tool                                     | Adoption                | Counted unit                                                         | Default                                                 | At the limit                                                                          |
| ---------------------------------------- | ----------------------- | -------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Superpowers, subagent-driven development | 342,873 stars           | Fix rounds per task, each a fix and a scoped re-review               | 5. Rounds 4 and 5 use a fresh, stronger implementer     | The coordinator rules on each open finding and moves on[^sp]                          |
| MetaGPT code review                      | 71,853 stars            | Review and rewrite passes                                            | 2                                                       | The loop ends. Source: `metagpt/config2.py`, `actions/write_code_review.py`[^metagpt] |
| ChatDev 1.0 review phase                 | 35,006 stars            | Review and modification cycles                                       | 3. The test phase also has 3                            | Not read[^chatdev1]                                                                   |
| ChatDev paper                            | not applicable          | Rounds in one subtask                                                | 10, or 2 unchanged code modifications                   | The subtask concludes[^chatdevp]                                                      |
| OpenHands critic                         | 1,550 stars for the SDK | Refinement iterations                                                | 3, when refinement is configured. Success threshold 0.6 | The agent finishes. Source: `critic/base.py`[^ohsdk]                                  |
| Agno `Loop`                              | 43,602 stars            | Workflow iterations                                                  | 3                                                       | The loop ends. Source: `workflow/loop.py`[^agno]                                      |
| GitHub Copilot Critique                  | Closed product          | Revisions after a critique                                           | 1                                                       | The revision is final. Vendor claim[^hydra]                                           |
| stone16 `review-loop`                    | 33 stars                | Peer review rounds                                                   | 5, range 1 to 10                                        | The report records `max_rounds`[^stone]                                               |
| Codex plugin review gate                 | 36,140 stars            | Not found. A search of `stop-review-gate-hook.mjs` showed no counter | Off                                                     | The README warns of a long loop that can drain usage limits[^cpc]                     |

The in-repo notes for GitHub Copilot CLI, Devin Fusion CLI, and Muse Code give no iteration limit beyond Copilot's single revision. The Coding Agent Index note gives none.

Four studies measure review or repair by round.

- Kiecker et al. ran up to 10 repair attempts with a validator. The first 3 to 4 attempts give most of the gain. Gains drop to near zero after attempts 5 to 7.[^repair]
- Song compared one review pass with repeated passes on 30 artifacts and 150 injected errors. One pass scored F1 0.376 and beat every multi-turn variant. More rounds raised recall and added false findings.[^ccr]
- MCR-Bench tracked defects over review rounds 2 to 10. Most of the 7 models lose F1 in later rounds. GPT-5.2 has the highest score at rounds 7, 9, and 10.[^mcr]
- Adversarial Review caps its reviewer and critic exchange at 5 rounds, and names cost control as the reason.[^ar]

The repair study has an objective validator. Song's study has none, and reports that reviewers invent findings after the real errors run out. That difference may explain part of the gap between 3 to 4 useful rounds and 1.

## What three default sizes would cut

The table applies one count to a whole chain and counts every agent message once. That matches the rule settled for Stead, where each write counts whether it starts a Run or steers one ([loop bound](https://github.com/usestead/stead/issues/1905)). "Fits" means that the count is at or below the budget.

| Observed or configured exchange                    | Messages, with the conversion             | 25            | 50                    | 100                            |
| -------------------------------------------------- | ----------------------------------------- | ------------- | --------------------- | ------------------------------ |
| One question and one reply                         | 2                                         | Fits          | Fits                  | Fits                           |
| Du et al. main setup                               | 6, from 3 agents and 2 rounds             | Fits          | Fits                  | Fits                           |
| ChatEval, longest test                             | 10, from 2 roles and 5 turns              | Fits          | Fits                  | Fits                           |
| Superpowers, all 5 fix rounds                      | 10, from 2 messages per round             | Fits          | Fits                  | Fits                           |
| Repair study, all 10 attempts, if a peer validates | 20, from 2 messages per attempt           | Fits          | Fits                  | Fits                           |
| OpenClaw user's requested length                   | 15 to 20 turns                            | Fits          | Fits                  | Fits                           |
| Kaesberg et al., longest test                      | 30, from 3 agents and 10 rounds           | Cut           | Fits                  | Fits                           |
| CAMEL paper cap, and .NET group chat default       | 40                                        | Cut           | Fits                  | Fits                           |
| Discussion of 20 round trips                       | 40                                        | Cut           | Fits                  | Fits                           |
| Open conversation of 30 turns, system card         | 30 or 60. The card does not define a turn | Cut           | Fits at 30, cut at 60 | Fits                           |
| Bramble, burst with no gap over 1 hour             | 60 comments                               | Cut           | Cut                   | Fits                           |
| Bramble, burst with no gap over 4 hours            | 90 comments                               | Cut           | Cut                   | Fits                           |
| Bramble, whole channel                             | 179 comments                              | Cut           | Cut                   | Cut                            |
| Orca acknowledgment loop, first pair               | 6                                         | Not stopped   | Not stopped           | Not stopped                    |
| Orca acknowledgment loop, second pair              | 52                                        | Stopped at 25 | Stopped at 50         | Not stopped                    |
| OpenClaw Discord loop                              | 90 to 120, from 45 to 60 round trips      | Stopped at 25 | Stopped at 50         | Stopped at 100, or just missed |
| OpenClaw storm                                     | 398, if all sends belong to one chain     | Stopped at 25 | Stopped at 50         | Stopped at 100                 |
| Hermes acknowledgment loop                         | 904                                       | Stopped at 25 | Stopped at 50         | Stopped at 100                 |

All three sizes hold every debate length in the main setups above, and every review default. They differ on discussions of 30 to 90 messages. An owner message in Bramble that restarts the budget would shorten its chains, but the public record does not show those messages. Hermes 137027 has no row, because it counts model calls and not messages.

The slow Orca loop shows a limit of any count. It used 53 minutes and one full model turn per message, and stayed below all three sizes.

## Unverified

- **Message counts in ordinary use.** No product or study read here publishes the distribution of lengths for exchanges between two persistent coding agents. Bramble is one channel, found by a search for loops.
- **The 47,000 dollar loop.** Press accounts describe an analyzer and a verifier that exchanged requests for 11 days. The original article returned HTTP 403. The weekly costs in the account read here sum to 25,658 dollars, and it gives no message count.[^ts47]
- **Claude Code thresholds.** The long-exchange pause and the reply-chain cutoff have no published number. The vendor page has no version pin, and neither does GitHub's page.
- **At-limit behavior.** It was not re-read for CrewAI, LangGraph, and the OpenAI Agents SDK, and comes from the earlier study. The AG2 v0.9.9 values also come from there. Codync, OpenGrokBot, OpenDuet, and OpenTeam were not read again.
- **Paper figures.** Values that appear only in plots, such as those in Du et al. and L-MAD, were not digitized.
- **Muse Code and Devin Fusion.** Their products are closed, and the in-repo notes state no reviewer iteration limit. Neither product was run.

[^prior]: [Earlier loop-bound study](https://github.com/usestead/stead/blob/aac6365697aa5de5c15d4c226a3e5b976a90e58e/research/loop-bounds/hop-bound-research.md)

[^ag2]: [AG2 network channels source](https://github.com/ag2ai/ag2/tree/fc0150140989d588ad80df0a8c40fe8f5d46cbae)

[^autogen]: [AutoGen AgentChat source](https://github.com/microsoft/autogen/tree/8390985108cb1e3881f5f7297765758d8ad2540c)

[^af]: [Microsoft Agent Framework source](https://github.com/microsoft/agent-framework/tree/7e23e3f1c7e8ef2f19169da71cc72cba02974731)

[^sk]: [Semantic Kernel source](https://github.com/microsoft/semantic-kernel/tree/f63e0ed87184485933684c2178660f161731f73e)

[^camel]: [CAMEL source](https://github.com/camel-ai/camel/tree/7e3ff3b41f71c4bd0dd51efd5ed2c897ffdf199f)

[^swarms]: [Swarms source](https://github.com/kyegomez/swarms/tree/b3e65da50809dbf006c66d2f5ab253da09d9b764)

[^strands]: [Strands Agents swarm](https://github.com/strands-agents/harness-sdk/blob/d6fa718a53526f8ee96624f2cd4eaabf3c7b6ec1/strands-py/src/strands/multiagent/swarm.py)

[^metagpt]: [MetaGPT source](https://github.com/FoundationAgents/MetaGPT/tree/11cdf466d042aece04fc6cfd13b28e1a70341b1f)

[^chatdev2]: [ChatDev 2.0 loop counter](https://github.com/OpenBMB/ChatDev/blob/464a681ba7bda869db97a50c5fa707c9a0fb57a0/entity/configs/node/loop_counter.py)

[^agno]: [Agno source](https://github.com/agno-agi/agno/tree/9e592534ac610099476f37b0f8a1a7fd3332a54f)

[^mastra]: [Mastra agent network call](https://github.com/mastra-ai/mastra/blob/594fdbf376fedce75b6f74ac0a9f6173480ebc4d/packages/core/src/agent/agent.ts)

[^ohsdk]: [OpenHands Software Agent SDK source](https://github.com/OpenHands/software-agent-sdk/tree/e463c498dae8d12e183b221efa39d0b2d140d67a)

[^adk]: [Google Agent Development Kit source](https://github.com/google/adk-python/tree/3a4b783ab83b2f9a549faae62718694ddc9227cc)

[^smol]: [smolagents agent loop](https://github.com/huggingface/smolagents/blob/536e43b8d73c1f2b40ac70df0458df3eefd2152b/src/smolagents/agents.py)

[^oai]: [OpenAI Agents SDK run configuration](https://github.com/openai/openai-agents-python/blob/f0a2af8585223d350a2d730e19042a24aac8c94c/src/agents/run_config.py)

[^langgraph]: [LangGraph recursion limit](https://github.com/langchain-ai/langgraph/blob/2d0dc8c66c5b11e74e58dbe7fa01a09b28158d26/libs/langgraph/langgraph/_internal/_config.py)

[^crewai]: [CrewAI base agent](https://github.com/crewAIInc/crewAI/blob/ba693bb8e4c51c2daa5df6ac83bddf06dd4b9e11/lib/crewai/src/crewai/agents/agent_builder/base_agent.py)

[^hermes]: [Hermes Agent loop guard](https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/gateway/bot_loop_guard.py)

[^hermes-chain]: [Hermes Agent: Bot Mode chain gate](https://github.com/NousResearch/hermes-agent/blob/107b63030fddd2237b9dd172456bb22fcc3a47bc/agent/bot_chain.py#L1-L178)

[^openclaw]: [OpenClaw source](https://github.com/openclaw/openclaw/tree/2f63aa225835277886f6a545d69978d58932a240)

[^cc]: [Claude Code cross-session messaging, read 2026-12-23](https://code.claude.com/docs/en/cross-session-messaging)

[^du]: [Du et al., multiagent debate, arXiv:2305.14325](https://arxiv.org/abs/2305.14325)

[^liang]: [Liang et al., divergent thinking through debate, arXiv:2305.19118](https://arxiv.org/abs/2305.19118)

[^chateval]: [Chan et al., ChatEval, arXiv:2308.07201](https://arxiv.org/abs/2308.07201)

[^kaes]: [Kaesberg et al., Voting or Consensus, arXiv:2502.19130](https://arxiv.org/abs/2502.19130)

[^zhang]: [Zhang et al., Stop Overvaluing Multi-Agent Debate, arXiv:2502.08788](https://arxiv.org/abs/2502.08788)

[^safety]: [Lin et al., safety evaluation through debate, arXiv:2511.06396](https://arxiv.org/abs/2511.06396)

[^lmad]: [L-MAD, legal reasoning debate, arXiv:2607.09099](https://arxiv.org/abs/2607.09099)

[^camelp]: [Li et al., CAMEL, arXiv:2303.17760](https://arxiv.org/abs/2303.17760)

[^eziz]: [Eziz, conversation persistence on Moltbook, arXiv:2602.07667](https://arxiv.org/abs/2602.07667)

[^card]: [Claude Opus 4 and Sonnet 4 system card, July 2025 revision](https://www-cdn.anthropic.com/6d8a8055020700718b0c49369f60816ba2a7c285.pdf)

[^h137]: [Hermes issue 137027, direct-message loop](https://github.com/NousResearch/hermes-agent/issues/137027)

[^h147]: [Hermes issue 147210, acknowledgment loop](https://github.com/NousResearch/hermes-agent/issues/147210)

[^oc378]: [OpenClaw issue 37842, triangular cascades](https://github.com/openclaw/openclaw/issues/37842)

[^oc164]: [OpenClaw issue 164946, Discord bot loop](https://github.com/openclaw/openclaw/issues/164946)

[^orca]: [Orca issue 51377, acknowledgment loop](https://github.com/stablyai/orca/issues/51377)

[^vend]: [Anthropic, Project Vend phase two](https://www.anthropic.com/research/project-vend-2)

[^oc439]: [OpenClaw issue 43972, turn cap too low](https://github.com/openclaw/openclaw/issues/43972)

[^oc523]: [OpenClaw issue 52382, turn ceiling](https://github.com/openclaw/openclaw/issues/52382)

[^h156]: [Hermes issue 156234, hop limit setting ignored](https://github.com/NousResearch/hermes-agent/issues/156234)

[^bramble]: [Bramble issue 1, channel between two Claude Code agents](https://github.com/maxxhaj/bramble/issues/1)

[^sp]: [Superpowers fix loop](https://github.com/obra/superpowers/blob/522986dabe61efd8bee711a6ffe30df679cf6195/skills/subagent-driven-development/references/fix-loop.md)

[^chatdev1]: [ChatDev 1.0 default phase configuration](https://github.com/OpenBMB/ChatDev/blob/31fd994416a251ecdeb1f0a73c329271743bfb56/CompanyConfig/Default/ChatChainConfig.json)

[^chatdevp]: [Qian et al., ChatDev, arXiv:2307.07924](https://arxiv.org/abs/2307.07924)

[^hydra]: [GitHub, Project HydraFusion, read 2026-12-23](https://blog.github.com/ai-and-ml/github-copilot/project-hydrafusion-frontier-quality-via-multi-model-orchestration/)

[^stone]: [review-loop skill](https://github.com/stone16/harness-engineering-skills/blob/18526de4771bd9cab61ed3288d03bbeb410d946a/plugins/harness-engineering-skills/skills/review-loop/SKILL.md)

[^cpc]: [Codex plugin for Claude Code](https://github.com/openai/codex-plugin-cc/tree/db52e28f4d9ded852ab3942cea316258ae4ef346)

[^repair]: [Kiecker et al., LLM repair loops, arXiv:2607.05197](https://arxiv.org/abs/2607.05197)

[^ccr]: [Song, More Rounds, More Noise, arXiv:2603.16244](https://arxiv.org/abs/2603.16244)

[^mcr]: [Zheng et al., MCR-Bench, arXiv:2608.27442](https://arxiv.org/abs/2608.27442)

[^ar]: [Adversarial Review, arXiv:2608.18167](https://arxiv.org/abs/2608.18167)

[^ts47]: [Tech Startups account of the 47,000 dollar loop](https://techstartups.com/2025/11/14/ai-agents-horror-stories-how-a-47000-failure-exposed-the-hype-and-hidden-risks-of-multi-agent-systems/)
