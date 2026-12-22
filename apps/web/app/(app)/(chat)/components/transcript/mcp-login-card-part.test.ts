import { describe, expect, it } from "vitest";

import {
  parseMcpLoginCardPart,
  withoutReplacedLoginCards,
} from "./mcp-login-card-part";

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

describe("withoutReplacedLoginCards", () => {
  const card = (serverName: string) => ({
    type: "data-mcp-login-card",
    data: { serverName, action: "settings" },
  });

  it("keeps the last card of each server and every other part", () => {
    const text = { type: "text", text: "hi" };
    const first = card("docs");
    const other = card("notes");
    const last = card("docs");

    expect(withoutReplacedLoginCards([first, text, other, last])).toStrictEqual(
      [text, other, last],
    );
    expect(withoutReplacedLoginCards([first, text, other, last])[2]).toBe(last);
  });

  it("reads a declared card", () => {
    expect(
      parseMcpLoginCardPart({
        type: "data-mcp-login-card",
        data: { serverName: "notes", action: "settings" },
      }),
    ).toEqual({ serverName: "notes", action: "settings" });
  });
});
