import fs from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, test } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "../../../../../..");

function parse(relativePath: string): ts.SourceFile {
  const absolutePath = path.join(repoRoot, relativePath);

  return ts.createSourceFile(
    absolutePath,
    fs.readFileSync(absolutePath, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}

function staticImports(source: ts.SourceFile): Array<string> {
  return source.statements.flatMap((statement) => {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.importClause?.isTypeOnly
    ) {
      return [];
    }

    return [statement.moduleSpecifier.text];
  });
}

function dynamicImports(source: ts.SourceFile): Array<string> {
  const imports: Array<string> = [];

  function visit(node: ts.Node): void {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      imports.push(node.arguments[0].text);
    }

    ts.forEachChild(node, visit);
  }

  visit(source);

  return imports;
}

function clientOnlyDynamicImports(source: ts.SourceFile): Array<string> {
  const imports: Array<string> = [];

  function visit(node: ts.Node): void {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "dynamic" &&
      node.arguments.length === 2 &&
      ts.isObjectLiteralExpression(node.arguments[1]) &&
      node.arguments[1].properties.some(
        (property) =>
          ts.isPropertyAssignment(property) &&
          property.name.getText(source) === "ssr" &&
          property.initializer.kind === ts.SyntaxKind.FalseKeyword,
      )
    ) {
      const loaderImports = dynamicImports(
        ts.createSourceFile(
          "loader.tsx",
          node.arguments[0].getText(source),
          ts.ScriptTarget.Latest,
          true,
          ts.ScriptKind.TSX,
        ),
      );

      imports.push(...loaderImports);
    }

    ts.forEachChild(node, visit);
  }

  visit(source);

  return imports;
}

/**
 * Whether a module's text statically imports or re-exports a value from a
 * module `specifier` matches. Type-only forms, whole or per specifier, ship
 * nothing. Text, not a parse: parsing several hundred files outlasts the test
 * timeout under coverage. An import or export statement ends at its semicolon.
 */
function loadsAtRuntime(text: string, specifier: string): boolean {
  if (new RegExp(`\\bimport\\s+"${specifier}"`).test(text)) return true;

  for (const match of text.matchAll(
    new RegExp(
      `\\b(?:import|export)\\s+([^;]*?)\\s+from\\s+"${specifier}"`,
      "g",
    ),
  )) {
    const clause = match[1].trim();

    if (clause.startsWith("type ")) continue;

    const named = /^\{([^}]*)\}$/.exec(clause);

    const typeOnly =
      named !== null &&
      named[1]
        .split(",")
        .map((specifier) => specifier.trim())
        .filter(Boolean)
        .every((specifier) => specifier.startsWith("type "));

    if (!typeOnly) return true;
  }

  return false;
}

describe("chat bundle boundary", () => {
  test.each([
    "packages/ui/src/components/ai-elements/message.tsx",
    "packages/ui/src/components/ai-elements/reasoning.tsx",
  ])("keeps the Streamdown plugin graph out of %s", (relativePath) => {
    const heavyImports = staticImports(parse(relativePath)).filter(
      (specifier) =>
        /streamdown|regex-tester|model-output-streamdown|message-response|reasoning-content|internal\/regex-tester/.test(
          specifier,
        ),
    );

    expect(heavyImports).toEqual([]);
  });

  test("loads markdown renderers from ChatMarkdownProvider, not the message row", () => {
    const row = parse(
      "apps/web/app/(app)/(chat)/components/transcript/chat-message-row.tsx",
    );

    const ready = parse(
      "apps/web/app/(app)/(chat)/components/session/use-chat-markdown-ready.tsx",
    );

    const renderers = [
      "@workspace/ui/components/ai-elements/message-response",
      "@workspace/ui/components/ai-elements/reasoning-content",
    ];

    expect(staticImports(row)).not.toEqual(expect.arrayContaining(renderers));
    expect(dynamicImports(row)).not.toEqual(expect.arrayContaining(renderers));
    expect(clientOnlyDynamicImports(row)).toEqual([]);

    expect(staticImports(ready)).not.toEqual(expect.arrayContaining(renderers));
    expect(dynamicImports(ready)).toEqual(expect.arrayContaining(renderers));
  });

  test("imports only types from the AI SDK", () => {
    // A runtime import from "ai" brings the whole SDK into the chat page
    // (`lib/services/chat/tool-parts.ts`).
    const webRoot = path.join(repoRoot, "apps/web");

    const sources = ["app", "components", "contexts", "hooks", "lib"]
      .flatMap((directory) =>
        fs.globSync(`${directory}/**/*.{ts,tsx}`, { cwd: webRoot }),
      )
      .filter(
        (file) =>
          !/\.(test|stories)\.tsx?$/.test(file) &&
          !file.includes("test-support"),
      );

    expect(sources.length).toBeGreaterThan(100);
    expect(
      sources.filter((file) =>
        loadsAtRuntime(fs.readFileSync(path.join(webRoot, file), "utf8"), "ai"),
      ),
    ).toEqual([]);
  });

  test("loads Shiki only on demand", () => {
    // The chat page renders tool rows statically, so a static import of Shiki
    // or its wrapper anywhere below them joins the page's first load.
    const uiRoot = path.join(repoRoot, "packages/ui/src");
    const wrapper = "lib/highlighter.ts";

    const sources = fs
      .globSync("**/*.{ts,tsx}", { cwd: uiRoot })
      .filter(
        (file) => !/\.(test|stories)\.tsx?$/.test(file) && file !== wrapper,
      );

    expect(fs.existsSync(path.join(uiRoot, wrapper))).toBe(true);
    expect(sources.length).toBeGreaterThan(50);
    expect(
      sources.filter((file) =>
        loadsAtRuntime(
          fs.readFileSync(path.join(uiRoot, file), "utf8"),
          String.raw`(?:shiki(?:/[^"]*)?|[^"]*/highlighter(?:\.js)?)`,
        ),
      ),
    ).toEqual([]);
  });

  test("loads the Markdown renderer's highlighter and diagrams only on demand", () => {
    // `/shared/[id]` imports the renderer statically, so a static import here
    // joins that page's first load.
    const plugins = parse(
      "packages/ui/src/components/ai-elements/streamdown-plugins.tsx",
    );

    const onDemand = ["@streamdown/code", "@streamdown/mermaid"];

    expect(staticImports(plugins)).toContain("@streamdown/math");
    expect(
      staticImports(plugins).filter((specifier) =>
        /^(?:shiki|mermaid|@streamdown\/(?:code|mermaid))(?:\/|$)/.test(
          specifier,
        ),
      ),
    ).toEqual([]);
    expect(new Set(dynamicImports(plugins))).toEqual(new Set(onDemand));
  });

  test.each([
    ['import { getToolName } from "ai";', true],
    ['import * as ai from "ai";', true],
    ['export { getToolName, isToolUIPart } from "ai";', true],
    ['import { type UIMessage, getToolName } from "ai";', true],
    ['import "ai";', true],
    ['import type { UIMessage } from "ai";', false],
    ['import { type UIMessage, type ToolUIPart } from "ai";', false],
    ['export { type UIMessage } from "ai";', false],
    ['export type { UIMessage } from "ai";', false],
    ['import { z } from "zod";', false],
  ])("reads %j as loading the SDK: %s", (source, loads) => {
    expect(loadsAtRuntime(source, "ai")).toBe(loads);
  });
});
