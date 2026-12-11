// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { useHydrated } from "./use-hydrated";

function Probe() {
  return <i>{String(useHydrated())}</i>;
}

describe("useHydrated", () => {
  const hosts: Array<HTMLElement> = [];

  afterEach(() => {
    for (const host of hosts.splice(0)) host.remove();
  });

  it("is false in the server HTML", () => {
    expect(renderToString(<Probe />)).toBe("<i>false</i>");
  });

  it("hydrates as false without a mismatch, then turns true", () => {
    const host = document.createElement("div");
    // safe-html: renderToString of this file's constant `<Probe />`.
    host.innerHTML = renderToString(<Probe />);
    document.body.append(host);
    hosts.push(host);
    const errors: Array<unknown> = [];

    act(() => {
      hydrateRoot(host, <Probe />, {
        onRecoverableError: (error) => errors.push(error),
      });
    });

    expect(errors).toEqual([]);
    expect(host.textContent).toBe("true");
  });

  it("is true at once on a client render", () => {
    expect(renderHook(() => useHydrated()).result.current).toBe(true);
  });
});
