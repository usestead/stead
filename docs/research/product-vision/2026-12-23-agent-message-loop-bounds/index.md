# Bounds on message chains between agents

Evidence for
[loop bound for chained Chat writes](https://github.com/usestead/stead/issues/1905)
on the map
[the way to subagents](https://github.com/usestead/stead/issues/1754): what a
bound on `write chat://` chains should count, and how large its default should
be.

- [Units that bound message chains between agents](./bound-units.md) - The unit each agent
  system and message protocol counts to bound a chain, where the counter lives,
  the failures each unit let through, and each unit graded against five Stead
  scenarios.
- [How long agents discuss: budgets, studies, and runaway exchanges](./discussion-lengths.md) - Default
  budgets in systems built for agent discussion, the round counts that debate
  studies report, runaway exchanges, review-loop limits, and what budgets of 25,
  50, and 100 would cut.
- [Agent messages when a session is stopped or deleted](./stop-and-deletion.md) - What
  peer harnesses do with a message for a stopped session, how far a stop reaches,
  what a sender learns when its recipient ends early, and what deletion does to
  queued messages.
- [Agent sessions that a person stopped: refuse, hold, or start](./stopped-recipient-agents.md) -
  Which of refuse, hold, and start thirteen agent systems use after a person
  stops a session, the hybrids among them, and the failures reported under each.
- [Messages for a deliberately stopped recipient outside agent harnesses](./stopped-recipient-systems.md) -
  The same choice in actor runtimes, workflow engines, job queues, messaging,
  and CI, with what a hold costs and what the sender is told.
- [Framing a message from another agent](./agent-message-framing.md) - The wrapper,
  the sender's identity, the escaping of the sender's text, and the host's own
  lines in nine agent systems, with reported spoofing and injection.
