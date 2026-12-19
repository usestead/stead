# Peer agents as child Runs

Evidence for the map
[the way to subagents](https://github.com/usestead/stead/issues/1754) and its
ticket
[how each peer agent class fits the child Chat and Run contract](https://github.com/usestead/stead/issues/2376):
which clauses of the settled subagent contract hold when a peer agent executes
the child Run.

- [Peer agent classes against the child Run contract](./capability-matrix.md) -
  Grades five ways to reach a peer coding agent against the settled subagent
  contract, and names the map decisions and Stead prerequisites that the grades
  change.
- [ACP peer agents as child Runs](./acp.md) - The contract graded for an agent
  reached over the Agent Client Protocol, with the workarounds that reference
  harnesses record.
- [Codex App Server as a child Run executor](./codex-app-server.md) - The
  contract graded for `codex app-server`, and how T3 Code builds its provider
  layer on it.
- [Vendor agent SDKs as child Runs](./agent-sdks.md) - The contract graded for
  the Claude Agent SDK and the Codex SDK, and whether an Antigravity SDK exists.
- [Observed CLI agents as child Runs](./observed-cli-agents.md) - The contract
  graded for a CLI agent watched through hooks or a terminal, and for a headless
  CLI driven over a JSON stream.
- [A2A peer agents as child Runs](./a2a.md) - The contract graded for a remote
  agent reached over Agent2Agent, and inbound A2A messages mapped onto the
  `write chat://` decisions.
- [Stead baseline for peer-executed Runs](./stead-baseline.md) - Where Stead's
  shipped code and specs assume its own model loop, and what a peer adapter
  would have to plug into.
