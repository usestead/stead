// @vitest-environment jsdom

import { act } from "@testing-library/react";
import { hydrateRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import {
  ChatMarkdownGate,
  ChatMarkdownProvider,
  type ChatMarkdownRenderers,
  setChatMarkdownLoadForTests,
} from "./use-chat-markdown-ready";

const RENDERERS: ChatMarkdownRenderers = {
  MessageResponse: () => null,
  ReasoningContent: () => null,
};

// What the server sent for the gate: its wrapper around a rendered transcript.
const SERVER_HTML =
  '<div class="contents [&amp;_button]:pointer-events-none" data-held-transcript=""><p>server transcript</p></div>';

function Page() {
  return (
    <ChatMarkdownProvider>
      <ChatMarkdownGate loading={<p>loading</p>}>
        <p>live transcript</p>
      </ChatMarkdownGate>
    </ChatMarkdownProvider>
  );
}

describe("ChatMarkdownGate in the browser", () => {
  let root: Root | undefined;
  let container: HTMLElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    setChatMarkdownLoadForTests(null);
  });

  function hydrate(load: () => Promise<ChatMarkdownRenderers>) {
    setChatMarkdownLoadForTests(load);
    const host = document.createElement("div");
    // safe-html: SERVER_HTML is this file's constant fixture string.
    host.innerHTML = SERVER_HTML;
    document.body.append(host);
    container = host;
    const errors: Array<unknown> = [];

    act(() => {
      root = hydrateRoot(host, <Page />, {
        onRecoverableError: (error) => errors.push(error),
      });
    });

    return { host, errors };
  }

  it("keeps the server transcript until the renderers load, then goes live", async () => {
    let finish: (renderers: ChatMarkdownRenderers) => void = () => {};

    const { host, errors } = hydrate(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );

    // Hydrated, renderers still loading: the server's markup is untouched,
    // with no spinner in its place.
    expect(host.textContent).toBe("server transcript");
    expect(errors).toEqual([]);

    await act(async () => {
      finish(RENDERERS);
      await Promise.resolve();
    });

    expect(host.textContent).toBe("live transcript");
    // The live transcript's buttons take clicks again.
    expect(host.firstElementChild?.className).toBe("contents");
    expect(host.querySelector("[data-held-transcript]")).toBeNull();
  });

  it("keeps the server transcript when the load fails", async () => {
    const { host } = hydrate(() => Promise.reject(new Error("chunk failed")));

    await act(async () => {
      await Promise.resolve();
    });

    expect(host.textContent).toBe("server transcript");
  });
});
