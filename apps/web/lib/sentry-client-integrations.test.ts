import { describe, expect, it, vi } from "vitest";

const replayIntegration = vi.hoisted(() => vi.fn(() => ({ name: "Replay" })));

vi.mock("@sentry/nextjs", () => ({
  replayIntegration,
  consoleLoggingIntegration: () => ({ name: "ConsoleLogs" }),
}));

import { clientIntegrations } from "./sentry-client-integrations";

describe("clientIntegrations", () => {
  it("installs Replay on an ordinary page", () => {
    replayIntegration.mockClear();

    expect(clientIntegrations("/chat/1").map(({ name }) => name)).toStrictEqual(
      ["Replay", "ConsoleLogs"],
    );
  });

  it("never constructs Replay on the callback page", () => {
    replayIntegration.mockClear();

    expect(
      clientIntegrations("/oauth/mcp/callback").map(({ name }) => name),
    ).toStrictEqual(["ConsoleLogs"]);
    expect(replayIntegration).not.toHaveBeenCalled();
  });
});
