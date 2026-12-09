import { describe, expect, it } from "vitest";

import { splitMiddleEllipsis } from "./middle-ellipsis.js";

describe("splitMiddleEllipsis", () => {
  it.each([
    ["a path keeps its file name", "/home/leo/stead/page.tsx", "/page.tsx"],
    [
      "a branch keeps its last segment",
      "feat/unified-search",
      "/unified-search",
    ],
    ["a trailing slash stays with its segment", "/srv/repos/", "/repos/"],
    [
      "a long last segment keeps its last characters",
      "feat/retire-the-grep-tool-after-search-ships",
      "search-ships",
    ],
    [
      "a file name keeps its extension",
      "Screenshot 2026-12-09 at 10.42.13.png",
      "10.42.13.png",
    ],
    ["a short name stays whole", "main", "main"],
    ["a root-level name splits by length", "/home", "me"],
  ])("%s", (_label, text, tail) => {
    const split = splitMiddleEllipsis(text);

    expect(split.tail).toBe(tail);
    expect(split.head + split.tail).toBe(text);
  });

  it("never splits a surrogate pair", () => {
    const split = splitMiddleEllipsis(`notes-${"😀".repeat(20)}`);

    expect(split.tail).toBe("😀".repeat(12));
  });
});
