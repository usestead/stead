import { readFileSync } from "node:fs";
import path from "node:path";

import { loadMainConfig } from "storybook/internal/common";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const storybookRoot = path.resolve(import.meta.dirname, "..");
const configDir = path.join(storybookRoot, ".storybook");

const aliasSchema = z.array(
  z.object({
    find: z.union([z.string(), z.instanceof(RegExp)]),
    replacement: z.string(),
  }),
);

const viteFinalSchema = z.function({
  input: [z.object({}), z.object({})],
  output: z.object({ resolve: z.object({ alias: aliasSchema }) }),
});

async function finalAliases(): Promise<z.infer<typeof aliasSchema>> {
  const main = await loadMainConfig({
    configDir,
    cwd: storybookRoot,
    skipCache: true,
  });

  const { viteFinal } = z.object({ viteFinal: viteFinalSchema }).parse(main);

  return viteFinal({}, {}).resolve.alias;
}

describe("Storybook Vite aliases", () => {
  // apps/web maps @workspace/runtime-safety to its TypeScript source. The
  // package builds as CommonJS, whose `export *` names Rollup cannot see, so a
  // preview build that resolved the package's dist would fail on any named
  // import the web sources make.
  it("resolves @workspace/runtime-safety to its source, like apps/web", async () => {
    const alias = (await finalAliases()).find(
      ({ find }) =>
        find instanceof RegExp && find.test("@workspace/runtime-safety"),
    );

    expect(alias?.replacement).toBe(
      path.resolve(storybookRoot, "../../packages/runtime-safety/src/index.ts"),
    );
    expect(readFileSync(alias?.replacement ?? "", "utf8")).toContain(
      'export * from "./authored-text"',
    );
  });
});
