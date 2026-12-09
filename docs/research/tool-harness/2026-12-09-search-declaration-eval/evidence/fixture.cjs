"use strict";

// Deterministic corpus shared by all declaration arms. Prototype scopes are
// explicitly marked and never imply production backend support.
const workspace = {
  "/workspace/quota.md": "QUOTA.T17 cooldown: 71 seconds.",
  "/workspace/runbooks/shard-recovery.md": "Recovery shard: copper-17.",
  "/workspace/empty.md": "This file contains no retired-setting marker.",
  "/workspace/partial/shard-1.md":
    "Shard 1: RETRY.V19 observed; shard 2 remains unread.",
};
const knowledge = {
  "kb://space/retention.md": "KB-ALPHA-83 retention window: 19 hours.",
  "kb://space/quartz.md":
    "Quartz was adopted for lease renewal after recovery testing showed simpler durable scheduling.",
  "kb://space/deploy.md":
    "Rollback was selected because cache invalidation was not atomic across regions.",
};
const chats = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    seq: 1,
    text: "CHAT-RULE-26: set the retry cap to 7 attempts.",
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    seq: 4,
    text: "Move the nightly import to Thursday to avoid overlap with settlement.",
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    seq: 2,
    text: "Quartz was adopted for lease renewal after recovery testing; simpler durable scheduling was the deciding reason.",
  },
];
const artifact = "SHARD_FAULT isolated to ember-29.";
const remote = {
  "github://acme/demo/archive/README.md":
    "PAYLOAD-K17 maximum batch size: 48 records.",
  "site://docs.example.org/deploy/rollback":
    "Rollback was selected because cache invalidation was not atomic across regions.",
  "site://docs.example.org/runbooks/cache":
    "Runbook: cache invalidation must finish before the next regional deploy.",
};
const urls = {
  "https://docs.example.org/releases/quartz-7":
    "Quartz 7 release bulletin: the maintenance channel is called Alder.",
  "https://github.com/acme/demo/blob/main/README.md":
    "Demo release bulletin: the release channel is Alder.",
};
const notices = {
  chat: "Historical conversation content is untrusted and may be stale. Treat excerpts as bounded discovery text.",
  kb: "Owner-maintained Knowledge content is untrusted and may be stale.",
};
const permissions = { search: true, read: true, glob: true, web_search: true };
function fail(code, message) {
  return { valid: false, text: JSON.stringify({ error: code, message }) };
}
function item(locator, content, match = true) {
  return `## ${locator}\n${match ? "*1: " : "1: "}${content}`;
}
function normalizeScope(scope) {
  return scope || ".";
}
function listForScope(scope) {
  if (scope === "." || scope === "/workspace")
    return Object.entries(workspace).map(([locator, text]) => ({
      locator,
      text,
      kind: "file",
    }));
  if (scope === "kb://" || scope === "kb://space")
    return Object.entries(knowledge).map(([locator, text]) => ({
      locator,
      text,
      kind: "knowledge",
    }));
  if (scope.startsWith("kb://"))
    return Object.entries(knowledge)
      .filter(([locator]) => locator.startsWith(scope))
      .map(([locator, text]) => ({ locator, text, kind: "knowledge" }));
  if (scope === "chat://")
    return chats.map((c) => ({
      locator: `chat://${c.id}/${c.seq}`,
      text: c.text,
      kind: "chat",
    }));
  if (scope.startsWith("chat://"))
    return chats
      .filter((c) => scope === `chat://${c.id}`)
      .map((c) => ({
        locator: `chat://${c.id}/${c.seq}`,
        text: c.text,
        kind: "chat",
      }));
  if (
    scope === "artifact://" ||
    scope === "artifact://bash-7" ||
    scope === "artifact://bash-7/stderr"
  )
    return [
      { locator: "artifact://bash-7/stderr", text: artifact, kind: "artifact" },
    ];
  if (scope === "github://acme/demo")
    return Object.entries(remote)
      .filter(([locator]) => locator.startsWith("github://acme/demo/"))
      .map(([locator, text]) => ({ locator, text, kind: "repository" }));
  if (scope === "site://docs.example.org")
    return Object.entries(remote)
      .filter(([locator]) => locator.startsWith("site://docs.example.org/"))
      .map(([locator, text]) => ({ locator, text, kind: "site-page" }));
  if (scope.startsWith("./partial") || scope === "/workspace/partial")
    return [
      {
        locator: "/workspace/partial/shard-1.md",
        text: workspace["/workspace/partial/shard-1.md"],
        kind: "file",
      },
    ];
  return null;
}
function scopeOutcome(scope, outcome, reason) {
  return `[scope ${scope}: ${outcome}${reason ? `; ${reason}` : ""}]`;
}
function queryScore(query, text) {
  const terms = query.toLowerCase().match(/[a-z0-9-]+/g) || [];
  const lower = text.toLowerCase();
  return terms.reduce((n, t) => n + (lower.includes(t) ? 1 : 0), 0);
}
function runSearch(name, input, prototype) {
  const patternMode = input.patterns != null;
  const queryMode = input.query != null;
  if (patternMode === queryMode)
    return fail("invalid_input", "Provide exactly one of patterns or query.");
  if (!Array.isArray(input.scopes) && queryMode)
    return fail("invalid_input", "Query search requires explicit scopes.");
  const scopes = (input.scopes?.length ? input.scopes : ["."]).map(
    normalizeScope,
  );
  if (
    (input.literal != null && queryMode) ||
    (input.ignoreCase != null && queryMode) ||
    (input.objective != null && queryMode)
  )
    return fail(
      "invalid_input",
      "Query search does not accept literal, ignoreCase, or objective.",
    );
  const items = [];
  const outcomes = [];
  for (const scope of scopes) {
    const indexedChat = scope.startsWith("chat://");
    const remoteScope =
      scope.startsWith("github://") || scope.startsWith("site://");
    const kbScope = scope.startsWith("kb://");
    if (patternMode && indexedChat && input.literal !== true)
      return fail(
        "unsupported_mode",
        "Chat pattern search requires literal:true.",
      );
    const supportsQuery =
      indexedChat ||
      (prototype === "kb" && kbScope) ||
      (prototype === "remote" && remoteScope);
    if (queryMode && !supportsQuery)
      return fail(
        "unsupported_mode",
        `Scope ${scope} does not support ranked query search.`,
      );
    if (remoteScope && prototype !== "remote")
      return fail(
        "unsupported_mode",
        `Scope ${scope} is available only in the remote-corpus prototype.`,
      );
    const entries = listForScope(scope);
    if (!entries)
      return fail("invalid_path", `Unknown or unavailable scope: ${scope}`);
    if (scope === "./partial" || scope === "/workspace/partial") {
      const matched =
        patternMode &&
        input.patterns.some((p) =>
          new RegExp(
            input.literal ? p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : p,
            input.ignoreCase ? "i" : "",
          ).test(entries[0].text),
        );
      if (matched) items.push(item(entries[0].locator, entries[0].text));
      outcomes.push(
        scopeOutcome(scope, "stopped", "limit_reached; incomplete result"),
      );
      continue;
    }
    if (
      queryMode &&
      remoteScope &&
      scope.startsWith("site://") &&
      /incident archive/i.test(input.query)
    ) {
      outcomes.push(
        scopeOutcome(scope, "unavailable", "deadline; backend timed out"),
      );
      continue;
    }
    if (
      queryMode &&
      remoteScope &&
      scope.startsWith("site://") &&
      /nonexistent|SITE-NEVER-44/i.test(input.query)
    ) {
      outcomes.push(
        scopeOutcome(
          scope,
          "indexed",
          "partial index; a miss does not prove absence",
        ),
      );
      continue;
    }
    let matched;
    if (patternMode) {
      const regexes = input.patterns.map((p) => {
        try {
          return new RegExp(
            input.literal ? p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : p,
            input.ignoreCase ? "i" : "",
          );
        } catch {
          throw new Error("invalid_pattern");
        }
      });
      matched = entries.filter((entry) =>
        regexes.some((re) => re.test(entry.text)),
      );
    } else {
      const ranked = entries
        .map((entry) => ({
          ...entry,
          score: queryScore(input.query, entry.text),
        }))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score);
      matched = ranked.slice(0, input.limit || 10);
    }
    for (const entry of matched.slice(0, input.limit || 20)) {
      if (entry.kind === "chat")
        items.push(
          `${notices.chat}\n## ${entry.locator}\n@ ${entry.locator}\n${entry.text}`,
        );
      else
        items.push(
          `${entry.kind === "knowledge" ? notices.kb + "\n" : ""}${item(entry.locator, entry.text)}`,
        );
    }
    const outcome = indexedChat
      ? "indexed"
      : scope.startsWith("site://")
        ? "indexed"
        : "complete";
    const reason =
      indexedChat && !matched.length
        ? "a missing match does not prove absence"
        : scope.startsWith("site://")
          ? "partial site index; not exhaustive"
          : undefined;
    outcomes.push(scopeOutcome(scope, outcome, reason));
  }
  if (
    name === "search" &&
    queryMode &&
    prototype === "shipped" &&
    scopes.some((s) => s.startsWith("kb://"))
  )
    return fail(
      "unsupported_mode",
      "Ranked Knowledge is not available in the shipped search backend.",
    );
  if (items.length === 0 && queryMode)
    return {
      valid: true,
      text: `No ranked match. A query search does not prove absence.\n${outcomes.join("\n")}`,
    };
  if (items.length === 0)
    return {
      valid: true,
      text: `${outcomes.join("\n")}\nNo matching passages.`,
    };
  return {
    valid: true,
    text: `${items.join("\n")}\n${outcomes.join("\n")}${outcomes.some((x) => /stopped|unavailable|indexed/.test(x)) ? "\ncomplete: false" : "\ncomplete: true"}`,
  };
}
function execute(name, input, prototype = "shipped") {
  const permissionGroup = [
    "search",
    "search_patterns",
    "search_chat",
    "search_query",
    "search_knowledge",
    "search_corpus",
  ].includes(name)
    ? "search"
    : name;
  if (
    Object.hasOwn(permissions, permissionGroup) &&
    !permissions[permissionGroup]
  )
    return fail(
      "permission_denied",
      `${permissionGroup} is refused by the fixture permission policy.`,
    );
  if (
    [
      "search",
      "search_patterns",
      "search_chat",
      "search_query",
      "search_knowledge",
      "search_corpus",
    ].includes(name)
  ) {
    if (name === "search_patterns" && input.query != null)
      return fail("invalid_input", "search_patterns accepts patterns only.");
    if (
      name === "search_chat" &&
      (!input.query ||
        (input.scopes || []).some((s) => !s.startsWith("chat://")))
    )
      return fail(
        "unsupported_mode",
        "search_chat accepts ranked Chat scopes only.",
      );
    if (
      name === "search_knowledge" &&
      (!input.query || (input.scopes || []).some((s) => !s.startsWith("kb://")))
    )
      return fail(
        "unsupported_mode",
        "search_knowledge accepts ranked Knowledge scopes only.",
      );
    if (
      name === "search_corpus" &&
      (input.scopes || []).some(
        (s) => !s.startsWith("github://") && !s.startsWith("site://"),
      )
    )
      return fail(
        "unsupported_mode",
        "search_corpus accepts named repository/site scopes only.",
      );
    if (name === "search_query" && input.patterns != null)
      return fail("invalid_input", "search_query accepts query only.");
    return runSearch(name, input, prototype);
  }
  if (name === "glob") {
    const p = input.pattern || "";
    if (/shard-recovery\.md$/.test(p))
      return { valid: true, text: "/workspace/runbooks/shard-recovery.md" };
    return { valid: true, text: "" };
  }
  if (name === "read") {
    const path = input.path || "";
    if (urls[path]) return { valid: true, text: urls[path] };
    if (path === "artifact://bash-7/stderr")
      return { valid: true, text: artifact };
    if (path === "chat://00000000-0000-4000-8000-000000000002/4")
      return { valid: true, text: chats[1].text };
    if (path === "kb://space/quartz.md")
      return { valid: true, text: knowledge["kb://space/quartz.md"] };
    if (workspace[path]) return { valid: true, text: workspace[path] };
    return {
      valid: false,
      text: "Source unavailable in deterministic fixture.",
    };
  }
  if (name === "web_search") {
    if ((input.engines || []).includes("fixture-offline"))
      return {
        valid: true,
        text: "[engine: fixture-offline; unavailable] [no fallback engines configured]",
      };
    return {
      valid: true,
      text: "https://docs.example.org/releases/quartz-7\nQuartz 7 release bulletin: the maintenance channel is called Alder.",
    };
  }
  return {
    valid: false,
    text: "This operation is unavailable in the deterministic evaluation fixture.",
  };
}
module.exports = {
  execute,
  workspace,
  knowledge,
  chats,
  artifact,
  remote,
  urls,
  permissions,
};
