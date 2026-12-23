// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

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

beforeEach(() => {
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
});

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

async function renderMarkdown() {
  const { MessageResponse } = await import("./message-response.js");

  return (markdown: string) =>
    act(async () => {
      root.render(createElement(MessageResponse, null, markdown));
    });
}

const settled = (assertion: () => void) =>
  vi.waitFor(async () => {
    await act(async () => {});
    assertion();
  });

const blockText = () =>
  document.querySelector('[data-streamdown="code-block-body"]')?.textContent;

const isHighlighted = () =>
  document.querySelector("[data-highlighted]") !== null;

async function mermaidPlugin() {
  const { streamdownPlugins } = await import("./streamdown-plugins.js");
  const plugin = streamdownPlugins.mermaid;

  if (!plugin) throw new Error("the Mermaid plugin is not configured");

  return plugin;
}

test("highlights the first code block without another render", async () => {
  const held = heldLoad();
  packages.loadCode = held.load;
  const render = await renderMarkdown();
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
  const render = await renderMarkdown();
  await render("```ts\nconst a = 1;\n```");

  await settled(() => expect(isHighlighted()).toBe(true));
});

test("a block that streams while the highlighter loads keeps growing", async () => {
  const held = heldLoad();
  packages.loadCode = held.load;
  const render = await renderMarkdown();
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
  const render = await renderMarkdown();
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
  const { streamdownPlugins } = await import("./streamdown-plugins.js");
  const onResult = vi.fn();
  const themes = streamdownPlugins.code?.getThemes();

  if (!themes) throw new Error("the code plugin is not configured");

  streamdownPlugins.code?.highlight(
    { code: "", language: "js", themes },
    onResult,
  );
  streamdownPlugins.code?.highlight(
    { code: "{}", language: "json", themes },
    onResult,
  );
  await settled(() => expect(highlights).toHaveLength(1));

  expect(highlights[0].language).toBe("json");
});

test("a failed highlighter load leaves the whole text and is tried again", async () => {
  const load = vi.fn().mockRejectedValue(new Error("chunk failed"));
  packages.loadCode = load;
  const render = await renderMarkdown();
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
  const { render } = (await mermaidPlugin()).getMermaid();

  await expect(
    render("id", 'flowchart LR\n  a@{ img: "https://attacker.example/p" }'),
  ).rejects.toThrow("Mermaid image nodes are not supported");
  expect(load).not.toHaveBeenCalled();
  // A safe source loads it, and is the only one it receives.
  await render("id", "flowchart LR\n  API --> Worker");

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
  const { render } = (await mermaidPlugin()).getMermaid();

  await expect(render("id", "flowchart LR")).resolves.toEqual({
    svg: "<svg></svg>",
  });
});

test("a failed Mermaid load shows the diagram error and is tried again", async () => {
  const load = vi.fn().mockRejectedValue(new Error("chunk failed"));
  packages.loadMermaid = load;
  stubIntersectionObserver(true);
  const render = await renderMarkdown();
  await render("```mermaid\nflowchart LR\n  API --> Worker\n```");
  await settled(() =>
    expect(document.body.textContent).toContain(
      "Mermaid Error: The diagram library could not be loaded",
    ),
  );
  expect(document.body.textContent).not.toContain("Loading diagram");
  await expect(
    (await mermaidPlugin()).getMermaid().render("id", "flowchart LR"),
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
  const { render } = (await mermaidPlugin()).getMermaid();

  await expect(render("id", "flowchart LR\n  API --")).rejects.toThrow(
    "Parse error on line 2",
  );
});
