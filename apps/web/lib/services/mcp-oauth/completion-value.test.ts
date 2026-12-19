import { describe, expect, it } from "vitest";

import { encodeCompletionValue, type CallbackInput } from "./completion-value";

function decode(value: string): CallbackInput {
  return JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
}

describe("encodeCompletionValue", () => {
  it("encodes code, state and iss as base64url JSON in that key order", () => {
    expect(
      encodeCompletionValue({
        code: "abc",
        state: "i.xyz",
        iss: "https://as.example",
      }),
    ).toBe(
      "eyJjb2RlIjoiYWJjIiwic3RhdGUiOiJpLnh5eiIsImlzcyI6Imh0dHBzOi8vYXMuZXhhbXBsZSJ9",
    );
  });

  it("omits iss when the callback had none", () => {
    expect(encodeCompletionValue({ code: "abc", state: "i.xyz" })).toBe(
      "eyJjb2RlIjoiYWJjIiwic3RhdGUiOiJpLnh5eiJ9",
    );
  });

  it("round-trips unicode and characters that need base64url", () => {
    const input = {
      code: "ключ/+?=é😀",
      state: "i.~~~???>>>",
      iss: "https://é",
    };

    const value = encodeCompletionValue(input);

    expect(decode(value)).toStrictEqual(input);
    expect(value).toMatch(/^[\w-]+$/);
  });

  it("adds the path segment after iss, and leaves it out on the bare callback", () => {
    const value = encodeCompletionValue({
      code: "abc",
      state: "i.xyz",
      iss: "https://as.example",
      segment: "seg-1",
    });

    expect(Buffer.from(value, "base64url").toString("utf8")).toBe(
      '{"code":"abc","state":"i.xyz","iss":"https://as.example","segment":"seg-1"}',
    );
    expect(
      Buffer.from(
        encodeCompletionValue({ code: "abc", state: "s", segment: "seg-1" }),
        "base64url",
      ).toString("utf8"),
    ).toBe('{"code":"abc","state":"s","segment":"seg-1"}');
  });

  it("writes no padding", () => {
    // One-byte and two-byte remainders both pad in plain base64.
    for (const code of ["a", "ab", "abc", "abcd"]) {
      expect(encodeCompletionValue({ code, state: "s" })).not.toContain("=");
    }
  });
});
