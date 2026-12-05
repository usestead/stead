import { describe, expect, it } from "vitest";

import { safeInternalPath } from "./safe-internal-path";

describe("safeInternalPath", () => {
  it("returns a same-origin path unchanged", () => {
    expect(safeInternalPath("/chat/abc?x=1#h")).toBe("/chat/abc?x=1#h");
  });

  it.each([
    ["tab", "/\t/evil.example"],
    ["newline", "/\n/evil.example"],
    ["carriage return", "/\r/evil.example"],
    ["backslash after slash", String.raw`/\evil.example`],
    ["tab then backslash", "/\t" + String.raw`\evil.example`],
    ["protocol-relative", "//evil.example"],
    ["dot segment", "/.//evil.example"],
    ["parent segment", "/..//evil.example"],
    ["encoded dot segment", "/%2e//evil.example"],
    ["segment then parent", "/a/..//evil.example"],
    ["absolute URL", "https://evil.example/path"],
    ["javascript scheme", "javascript:alert(1)"],
    ["empty", ""],
    ["null", null],
  ])("falls back to / for %s", (_name, raw) => {
    expect(safeInternalPath(raw)).toBe("/");
  });
});
