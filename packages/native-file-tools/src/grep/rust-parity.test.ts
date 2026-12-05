import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { GREP_LIMITS } from "./limits";

// The Machine daemon enforces the same walk policy fixed set and pattern
// bounds as the host walk, but nothing generates one side from the other.
// This reads both declarations so a change on one side fails here.
const CRATE_SRC = resolve(__dirname, "../../../../crates/machine-grep/src");

const TS_SRC = resolve(__dirname, "..");

function declaration(path: string, pattern: RegExp, what: string): string {
  const match = pattern.exec(readFileSync(path, "utf8"));
  const captured = match?.[1];

  if (captured === undefined) {
    throw new Error(
      `Declaration of ${what} not found in ${path}; update rust-parity.test.ts`,
    );
  }

  return captured;
}

function quotedNames(body: string): Array<string> {
  const names = Array.from(
    body.matchAll(/"([^"]+)"/g),
    (match) => match[1] ?? "",
  );

  return names.sort();
}

describe("Rust and TypeScript walk and grep bounds", () => {
  it("name the same walk policy fixed set", () => {
    const rust = declaration(
      resolve(CRATE_SRC, "walk_policy.rs"),
      /pub const FIXED_SET: \[&str; \d+\] = \[([^\]]*)\];/,
      "FIXED_SET",
    );

    const ts = declaration(
      resolve(TS_SRC, "walk-policy.ts"),
      /const WALK_FIXED_SET = new Set\(\[([^\]]*)\]\);/,
      "WALK_FIXED_SET",
    );

    expect(quotedNames(rust).length).toBeGreaterThan(0);
    expect(quotedNames(ts)).toEqual(quotedNames(rust));
  });

  it("use the same grep limits", () => {
    const lib = resolve(CRATE_SRC, "lib.rs");

    const rustConstant = (name: string) =>
      declaration(
        lib,
        new RegExp(`^const ${name}: usize = ([^;]+);$`, "m"),
        name,
      );

    expect(rustConstant("MAX_PATTERNS")).toBe(String(GREP_LIMITS.maxPatterns));
    expect(rustConstant("MAX_PATTERN_BYTES")).toBe(
      String(GREP_LIMITS.maxPatternBytes),
    );
    expect(rustConstant("MAX_LINE_BYTES")).toBe("4 * 1024 * 1024");
    expect(GREP_LIMITS.lineBytes).toBe(4 * 1024 * 1024);
  });
});
