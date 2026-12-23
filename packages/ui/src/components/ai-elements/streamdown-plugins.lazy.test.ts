// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Streamdown, type PluginConfig } from "streamdown";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

// The two packages the plugins load on demand. `loadCode` and `loadMermaid` run
// when their package is imported, so a test can hold a load or make it fail.
const packages = {
  loadCode: async (): Promise<void> => {},
  loadMermaid: async (): Promise<void> => {},
  highlight: vi.fn(),
  createMermaidPlugin: vi.fn(),
  render: vi.fn(),
};

type Highlight = {
  code: string;
  language: string;
  finish: () => void;
};

let highlights: Array<Highlight>;
let root: Root;
let plugins: PluginConfig;

const tokens = (content: string) => ({
  bg: "transparent",
  fg: "inherit",
  tokens: [[{ content, offset: 0, htmlAttrs: { "data-highlighted": "" } }]],
});

/** Reports every observed element as visible, or never reports. */
function stubIntersectionObserver(visible: boolean) {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(notify: (entries: Array<object>) => void) {
        if (visible) queueMicrotask(() => notify([{ isIntersecting: true }]));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  );
}

/** Plugins that load nothing, for the render that loads Streamdown's blocks. */
const idlePlugins: PluginConfig = {
  code: {
    name: "shiki",
    type: "code-highlighter",
    getThemes: () => ["github-light", "github-dark"],
    getSupportedLanguages: () => [],
    supportsLanguage: () => true,
    highlight: packages.highlight,
  },
  mermaid: {
    name: "mermaid",
    type: "diagram",
    language: "mermaid",
    getMermaid: () => ({ initialize: () => {}, render: packages.render }),
  },
};

const loadLimitMs = 60_000;

// Streamdown imports its code and diagram blocks when it first renders one, and
// exports neither, so only a render loads them. A slow machine needs seconds
// for that, which must not count against a test: a test that times out keeps
// rendering during the next ones. Hence a hook with a limit of its own.
beforeAll(async () => {
  stubIntersectionObserver(true);
  const blocks = createRoot(document.createElement("div"));

  const blocksLoaded = Promise.all([
    new Promise<void>((resolve) => {
      packages.highlight.mockImplementation(() => {
        resolve();

        return null;
      });
    }),
    new Promise<void>((resolve) => {
      packages.render.mockImplementation(async () => {
        resolve();

        return { svg: "<svg></svg>" };
      });
    }),
  ]);

  // Not in `act`, which would hold the blocks back until it returns.
  blocks.render(
    createElement(
      Streamdown,
      { plugins: idlePlugins },
      "```ts\na\n```\n\n```mermaid\nflowchart LR\n```",
    ),
  );
  await blocksLoaded;
  blocks.unmount();
  vi.unstubAllGlobals();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
}, loadLimitMs);

beforeEach(async () => {
  // Each test starts with neither package loaded. A mock keeps what its
  // factory returned, so it is registered again for each test.
  vi.resetModules();
  vi.doMock("@streamdown/code", async () => {
    await packages.loadCode();

    return { code: { highlight: packages.highlight } };
  });
  vi.doMock("@streamdown/mermaid", async () => {
    await packages.loadMermaid();

    return { createMermaidPlugin: packages.createMermaidPlugin };
  });
  stubIntersectionObserver(false);
  packages.loadCode = async () => {};

  packages.loadMermaid = async () => {};

  highlights = [];
  packages.highlight.mockReset().mockImplementation((options, callback) => {
    highlights.push({
      ...options,
      finish: () => callback(tokens(options.code)),
    });

    return null;
  });
  packages.render.mockReset().mockResolvedValue({ svg: "<svg></svg>" });
  packages.createMermaidPlugin.mockReset().mockReturnValue({
    getMermaid: () => ({ render: packages.render }),
  });
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  // Only this module starts afresh; the renderer above stays loaded.
  plugins = (await import("./streamdown-plugins.js")).streamdownPlugins;
}, loadLimitMs);

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** A load the test finishes by hand. */
function heldLoad() {
  let finish = () => {};

  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });

  return { load: () => held, finish };
}

const render = (markdown: string) =>
  act(async () => {
    root.render(createElement(Streamdown, { plugins }, markdown));
  });

const settled = (assertion: () => void) =>
  vi.waitFor(async () => {
    await act(async () => {});
    assertion();
  });

const blockText = () =>
  document.querySelector('[data-streamdown="code-block-body"]')?.textContent;

const isHighlighted = () =>
  document.querySelector("[data-highlighted]") !== null;

function mermaidInstance() {
  if (!plugins.mermaid) throw new Error("the Mermaid plugin is not configured");

  return plugins.mermaid.getMermaid();
}

test("highlights the first code block without another render", async () => {
  const held = heldLoad();
  packages.loadCode = held.load;
  await render("```ts\nconst a = 1;\n```");
  await settled(() => expect(blockText()).toBe("const a = 1;"));
  expect(isHighlighted()).toBe(false);

  held.finish();
  await settled(() => expect(highlights).toHaveLength(1));
  await act(async () => highlights[0].finish());

  expect(isHighlighted()).toBe(true);
  expect(blockText()).toBe("const a = 1;");
});

test("delivers a result the loaded highlighter already has", async () => {
  packages.highlight.mockImplementation(({ code }) => tokens(code));
  await render("```ts\nconst a = 1;\n```");

  await settled(() => expect(isHighlighted()).toBe(true));
});

test("a block that streams while the highlighter loads keeps growing", async () => {
  const held = heldLoad();
  packages.loadCode = held.load;
  await render("```ts\nconst");
  await settled(() => expect(blockText()).toBe("const"));
  await render("```ts\nconst a");
  await settled(() => expect(blockText()).toBe("const a"));

  held.finish();
  await settled(() => expect(highlights).toHaveLength(2));
  expect(highlights.map(({ code }) => code)).toEqual(["const", "const a"]);

  // The grammar is still loading: new text shows at once here too.
  await render("```ts\nconst a = 1;\n```");
  await settled(() => expect(blockText()).toBe("const a = 1;"));
  await act(async () => highlights.forEach(({ finish }) => finish()));

  expect(blockText()).toBe("const a = 1;");
  expect(isHighlighted()).toBe(true);
});

test("a highlighted block keeps its colors until the next ones arrive", async () => {
  await render("```ts\nconst");
  await settled(() => expect(highlights).toHaveLength(1));
  await act(async () => highlights[0].finish());
  expect(isHighlighted()).toBe(true);

  await render("```ts\nconst a");
  await settled(() => expect(highlights).toHaveLength(2));
  expect(isHighlighted()).toBe(true);

  await act(async () => highlights[1].finish());
  expect(blockText()).toBe("const a");
});

test("a partial language name leaves no result to arrive late", async () => {
  const onResult = vi.fn();
  const themes = plugins.code?.getThemes();

  if (!themes) throw new Error("the code plugin is not configured");

  plugins.code?.highlight({ code: "", language: "js", themes }, onResult);
  plugins.code?.highlight({ code: "{}", language: "json", themes }, onResult);
  await settled(() => expect(highlights).toHaveLength(1));

  expect(highlights[0].language).toBe("json");
});

test("a failed highlighter load leaves the whole text and is tried again", async () => {
  const load = vi.fn().mockRejectedValue(new Error("chunk failed"));
  packages.loadCode = load;
  await render("```ts\nconst");
  await settled(() => expect(load).toHaveBeenCalled());
  await render("```ts\nconst a");
  await settled(() => expect(blockText()).toBe("const a"));
  expect(highlights).toEqual([]);

  load.mockResolvedValue(undefined);
  await render("```ts\nconst a = 1;\n```");
  await settled(() => expect(highlights).toHaveLength(1));
  await act(async () => highlights[0].finish());

  expect(blockText()).toBe("const a = 1;");
  expect(isHighlighted()).toBe(true);
});

test("an unsafe diagram never loads Mermaid", async () => {
  const load = vi.fn(async () => {});
  packages.loadMermaid = load;
  const diagram = mermaidInstance();

  await expect(
    diagram.render(
      "id",
      'flowchart LR\n  a@{ img: "https://attacker.example/p" }',
    ),
  ).rejects.toThrow("Mermaid image nodes are not supported");
  expect(load).not.toHaveBeenCalled();
  // A safe source loads it, and is the only one it receives.
  await diagram.render("id", "flowchart LR\n  API --> Worker");

  expect(load).toHaveBeenCalledTimes(1);
  expect(packages.render.mock.calls).toEqual([
    ["id", "flowchart LR\n  API --> Worker"],
  ]);
});

test("the first render already has the security configuration", async () => {
  packages.render.mockImplementation(async () => {
    expect(packages.createMermaidPlugin).toHaveBeenCalledExactlyOnceWith({
      config: {
        htmlLabels: false,
        secure: expect.arrayContaining(["htmlLabels", "dompurifyConfig"]),
        dompurifyConfig: { FORBID_TAGS: ["img", "image"] },
      },
    });

    return { svg: "<svg></svg>" };
  });
  const diagram = mermaidInstance();

  await expect(diagram.render("id", "flowchart LR")).resolves.toEqual({
    svg: "<svg></svg>",
  });
});

test("a failed Mermaid load shows the diagram error and is tried again", async () => {
  const load = vi.fn().mockRejectedValue(new Error("chunk failed"));
  packages.loadMermaid = load;
  stubIntersectionObserver(true);
  await render("```mermaid\nflowchart LR\n  API --> Worker\n```");
  await settled(() =>
    expect(document.body.textContent).toContain(
      "Mermaid Error: The diagram library could not be loaded",
    ),
  );
  expect(document.body.textContent).not.toContain("Loading diagram");
  await expect(
    mermaidInstance().render("id", "flowchart LR"),
  ).rejects.toMatchObject({
    message: "The diagram library could not be loaded",
    cause: expect.any(Error),
  });

  load.mockResolvedValue(undefined);
  await render(
    "```mermaid\nflowchart LR\n  API --> Worker\n  API --> Database\n```",
  );
  await settled(() =>
    expect(document.querySelector('[data-streamdown="mermaid"] svg')).not.toBe(
      null,
    ),
  );
  expect(document.body.textContent).not.toContain("Mermaid Error:");
});

test("an error from Mermaid about the source keeps its own text", async () => {
  packages.render.mockRejectedValue(new Error("Parse error on line 2"));
  const diagram = mermaidInstance();

  await expect(diagram.render("id", "flowchart LR\n  API --")).rejects.toThrow(
    "Parse error on line 2",
  );
});
