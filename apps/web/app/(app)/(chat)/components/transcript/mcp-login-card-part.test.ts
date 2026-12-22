import { describe, expect, it } from "vitest";

import { parseMcpLoginCardPart } from "./mcp-login-card-part";

describe("parseMcpLoginCardPart", () => {
  it("reads the card a stored part holds", () => {
    const card = {
      serverName: "docs",
      resourceOrigin: "https://mcp.example.com",
      issuerHost: "auth.example.com",
      action: "connect",
    };

    expect(
      parseMcpLoginCardPart({ type: "data-mcp-login-card", data: card }),
    ).toEqual(card);
  });

  it("renders nothing for a part of another shape", () => {
    expect(
      parseMcpLoginCardPart({
        type: "data-mcp-login-card",
        data: { serverName: "docs", action: "open" },
      }),
    ).toBeNull();
    expect(parseMcpLoginCardPart(null)).toBeNull();
  });
});
