// @vitest-environment jsdom

// jsdom, not a story: the click must land between the hydration commit and
// its passive effects, and a story renders on the client only.

import { useLayoutEffect } from "react";
import { act, screen } from "@testing-library/react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Sidebar, SidebarProvider } from "@workspace/ui/components/sidebar";

import { MainRailTrigger } from "./main-rail";

let host: HTMLElement;
let root: Root | undefined;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  vi.stubGlobal("innerWidth", 390);
  // jsdom doesn't implement matchMedia, which useIsMobile subscribes to.
  vi.stubGlobal("matchMedia", () => new EventTarget());
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  document.cookie = "sidebar_state=; path=/; max-age=0";
  vi.unstubAllGlobals();
});

/** Layout effects run in the hydration commit, before passive effects. */
function TapInHydrationCommit() {
  useLayoutEffect(() => {
    screen.getByRole("button", { name: "Toggle Sidebar" }).click();
  }, []);

  return null;
}

it("opens the phone sheet on a tap in the hydration commit (#2400)", () => {
  const rail = (
    <SidebarProvider>
      <Sidebar>Rail content</Sidebar>
      <MainRailTrigger />
      <TapInHydrationCommit />
    </SidebarProvider>
  );

  // safe-html: renderToString of this file's constant rail.
  host.innerHTML = renderToString(rail);

  act(() => {
    root = hydrateRoot(host, rail);
  });

  expect(screen.getByRole("dialog").textContent).toContain("Rail content");
  // The desktop rail's saved state stays untouched.
  expect(document.cookie).not.toContain("sidebar_state");
});
