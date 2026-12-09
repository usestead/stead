import { describe, expect, it } from "vitest";

import { middleEllipsisCandidates } from "./middle-ellipsis.js";

describe("middleEllipsisCandidates", () => {
  it("drops whole folders after a path's root, then keeps the last segment", () => {
    const candidates = middleEllipsisCandidates(
      "/home/leo/stead/apps/page.tsx",
      "path",
    );

    expect(candidates.slice(0, 5)).toEqual([
      "/home/…/stead/apps/page.tsx",
      "/home/…/apps/page.tsx",
      "/home/…/page.tsx",
      "…/page.tsx",
      "pa…e.tsx",
    ]);
  });

  it.each([
    ["a home-relative path", "~/notes/drafts/long.md", "~/…/drafts/long.md"],
    ["a remote", "github.com/usestead/stead", "github.com/…/stead"],
    [
      "a locator",
      "machine://host/srv/repos/stead",
      "machine://host/…/repos/stead",
    ],
    ["a trailing slash", "/srv/repos/stead/", "/srv/…/stead/"],
    ["a prefixed path", "host · /home/leo/stead", "host · /…/leo/stead"],
  ])("keeps the root of %s", (_label, text, first) => {
    expect(middleEllipsisCandidates(text, "path")[0]).toBe(first);
  });

  it("keeps a file name's extension", () => {
    const candidates = middleEllipsisCandidates(
      "Screenshot 2026-12-09.png",
      "file",
    );

    expect(candidates[0]).toBe("Screenshot…2026-12-09.png");
    expect(candidates.every((candidate) => candidate.endsWith(".png"))).toBe(
      true,
    );
    expect(candidates.at(-1)).toBe("….png");
  });

  it.each([
    ["project.code-workspace", ".code-workspace"],
    ["very-long-financial-report.spreadsheet", ".spreadsheet"],
  ])("keeps the long extension of %s", (name, extension) => {
    const candidates = middleEllipsisCandidates(name, "file");

    expect(candidates.every((candidate) => candidate.endsWith(extension))).toBe(
      true,
    );
  });

  it("cuts a dotted tail too long to be an extension", () => {
    const candidates = middleEllipsisCandidates(
      "archive.some-long-token-name",
      "file",
    );

    expect(candidates[0]).toBe("archive.some-l…ng-token-name");
  });

  it("cuts a name without an extension in its middle", () => {
    expect(middleEllipsisCandidates(".env", "file").at(-1)).toBe("…");
    expect(middleEllipsisCandidates("projects", "file")[0]).toBe("proj…cts");
  });

  it("drops whole words after a branch's prefix", () => {
    const candidates = middleEllipsisCandidates(
      "stead/clear-field-layout-0192",
      "branch",
    );

    expect(candidates.slice(0, 3)).toEqual([
      "stead/…-field-layout-0192",
      "stead/…-layout-0192",
      "stead/…-0192",
    ]);
  });

  it("keeps both ends of a branch without separators", () => {
    const [first] = middleEllipsisCandidates(
      "abcdefghijklmnopqrstuvwxyz0123456789",
      "branch",
    );

    expect(first).toBe("abcdefghijklmnopqr…tuvwxyz0123456789");
  });

  it("keeps both ends of a branch with no separator after its prefix", () => {
    const [first] = middleEllipsisCandidates(
      "feat/abcdefghijklmnopqrstuvwxyz",
      "branch",
    );

    expect(first).toBe("feat/abcdefghij…lmnopqrstuvwxyz");
  });

  it("keeps the separator of a branch without a slash", () => {
    const candidates = middleEllipsisCandidates("main-live", "branch");

    expect(candidates).toContain("m…-live");
    expect(candidates).not.toContain("m…live");
    expect(candidates.at(-1)).toBe("…");
  });

  it.each([
    ["one long path segment", `/${"a".repeat(20_000)}`, "path" as const],
    ["many path segments", "/a".repeat(10_000), "path" as const],
    ["many branch words", "-a".repeat(10_000), "branch" as const],
    ["a long file name", `${"a".repeat(20_000)}.md`, "file" as const],
  ])("bounds the candidates of %s", (_label, text, kind) => {
    const candidates = middleEllipsisCandidates(text, kind);
    const characters = candidates.reduce((sum, value) => sum + value.length, 0);

    expect(candidates.length).toBeLessThan(2000);
    expect(characters).toBeLessThan(2_000_000);
  });

  it("never splits a surrogate pair", () => {
    const candidates = middleEllipsisCandidates(
      `notes-${"😀".repeat(4)}.md`,
      "file",
    );

    expect(candidates[0]).toBe("notes…😀😀😀😀.md");
  });
});
