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
    // Recording a long transcript costs the page as much memory as showing it.
    expect(replayIntegration).toHaveBeenCalledWith({ block: ['[role="log"]'] });
  });

  it("never constructs Replay on the callback page", () => {
    replayIntegration.mockClear();

    expect(
      clientIntegrations("/oauth/mcp/callback").map(({ name }) => name),
    ).toStrictEqual(["ConsoleLogs"]);
    expect(replayIntegration).not.toHaveBeenCalled();
  });

  it("never constructs Replay on the callback page of an issuer", () => {
    replayIntegration.mockClear();

    expect(
      clientIntegrations(
        "/oauth/mcp/callback/ZE2J8ayaFIfCkeB3Lk-qemb1r9-rp1zMy8gyNIm2Xq0",
      ).map(({ name }) => name),
    ).toStrictEqual(["ConsoleLogs"]);
    expect(replayIntegration).not.toHaveBeenCalled();
  });
});
