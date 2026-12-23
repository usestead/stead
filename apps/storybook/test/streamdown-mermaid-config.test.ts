import mermaid from "mermaid";
import { describe, expect, test } from "vitest";

import { streamdownPlugins } from "@workspace/ui/components/ai-elements/streamdown-plugins";

describe("Streamdown Mermaid security configuration", () => {
  test("pins image-related settings from the first render on", async () => {
    const plugin = streamdownPlugins.mermaid;

    if (!plugin) {
      throw new Error("Streamdown Mermaid plugin is not configured");
    }

    // Mermaid loads and is configured inside `render`. Drawing needs a
    // browser, so only the configuration it started with is checked here.
    await plugin
      .getMermaid()
      .render("diagram", "flowchart LR\n  API --> Worker")
      .catch(() => {});
    const config = mermaid.mermaidAPI.getConfig();

    expect(config.htmlLabels).toBe(false);
    expect(config.secure).toEqual(
      expect.arrayContaining(["htmlLabels", "dompurifyConfig"]),
    );
    expect(config.dompurifyConfig).toEqual({
      FORBID_TAGS: expect.arrayContaining(["img", "image"]),
    });
  });
});
