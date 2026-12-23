import { describe, expect, it } from "vitest";

import { languageForPath } from "@workspace/ui/lib/highlighter";

describe("languageForPath", () => {
  it.each([
    ["src/main.ts:3-4", "ts"],
    ["Dockerfile", "dockerfile"],
    ["notes.unknown", undefined],
    ["https://example.com/page", undefined],
  ])("reads %s as %s", (path, language) => {
    expect(languageForPath(path)).toBe(language);
  });
});
