import { describe, expect, it } from "vitest";

import { readCallbackInput } from "./callback-input";

const PATH = "/oauth/mcp/callback";

describe("readCallbackInput", () => {
  it("reads code, state and iss", () => {
    expect(
      readCallbackInput(PATH, "?code=c&state=i.s&iss=https%3A%2F%2Fas.example"),
    ).toStrictEqual({
      kind: "ready",
      input: { code: "c", state: "i.s", iss: "https://as.example" },
    });
  });

  it("leaves iss out when absent", () => {
    expect(readCallbackInput(PATH, "?code=c&state=s")).toStrictEqual({
      kind: "ready",
      input: { code: "c", state: "s" },
    });
  });

  it("refuses a missing code or state", () => {
    expect(readCallbackInput(PATH, "?state=s")).toStrictEqual({
      kind: "invalid",
    });
    expect(readCallbackInput(PATH, "?code=c")).toStrictEqual({
      kind: "invalid",
    });
    expect(readCallbackInput(PATH, "?code=&state=s")).toStrictEqual({
      kind: "invalid",
    });
    expect(readCallbackInput(PATH, "")).toStrictEqual({ kind: "invalid" });
  });

  it("refuses a repeated iss, code or state", () => {
    expect(
      readCallbackInput(PATH, "?code=c&state=s&iss=a&iss=b"),
    ).toStrictEqual({ kind: "invalid" });
    expect(readCallbackInput(PATH, "?code=c&code=d&state=s")).toStrictEqual({
      kind: "invalid",
    });
    expect(readCallbackInput(PATH, "?code=c&state=s&state=t")).toStrictEqual({
      kind: "invalid",
    });
  });

  it("reports an error parameter and shows no value", () => {
    expect(
      readCallbackInput(PATH, "?error=access_denied&code=c&state=s"),
    ).toStrictEqual({ kind: "error", owner: false });
  });

  it("tells an owner login apart in an error callback", () => {
    expect(
      readCallbackInput(PATH, "?error=access_denied&state=o.s"),
    ).toStrictEqual({ kind: "error", owner: true });
    expect(
      readCallbackInput(PATH, "?error=access_denied&state=o.s&state=o.t"),
    ).toStrictEqual({ kind: "error", owner: false });
  });

  it("reads the issuer segment of the callback path", () => {
    const segment = "ZE2J8ayaFIfCkeB3Lk-qemb1r9-rp1zMy8gyNIm2Xq0";

    expect(
      readCallbackInput(`${PATH}/${segment}`, "?code=c&state=s"),
    ).toStrictEqual({
      kind: "ready",
      input: { code: "c", state: "s", segment },
    });
  });

  it("refuses a path that is not the callback", () => {
    for (const path of [`${PATH}/extra`, `${PATH}/a/b`, "/oauth/mcp"]) {
      expect(readCallbackInput(path, "?code=c&state=s")).toStrictEqual({
        kind: "invalid",
      });
    }
  });

  it("refuses a URL longer than 8 KiB and accepts one of exactly 8 KiB", () => {
    const prefix = `${PATH}?code=`;

    const tail = "&state=s";

    const fill = (length: number) =>
      "a".repeat(length - prefix.length - tail.length);

    const atLimit = `?code=${fill(8192)}${tail}`;
    const overLimit = `?code=${fill(8193)}${tail}`;

    expect(readCallbackInput(PATH, atLimit).kind).toBe("ready");
    expect(readCallbackInput(PATH, overLimit)).toStrictEqual({
      kind: "invalid",
    });
  });
});
