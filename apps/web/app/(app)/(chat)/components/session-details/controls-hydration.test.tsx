// @vitest-environment jsdom

// jsdom, not a story: the assertions need server HTML and hydrateRoot, and a
// story renders on the client only.

import { act, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { hydrateRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SidebarProvider } from "@workspace/ui/components/sidebar";

import { chatQueryKeys, type ChatResponse } from "@/lib/services/chat/queries";
import { stubFetch } from "@/lib/test-support/fetch-stub";

import { SessionDetails, SessionDetailsTrigger } from "./index";
import { parseSessionDetailsLayout } from "./details-cookie";
import { SessionDetailsProvider } from "./details-state";

vi.mock("next/navigation", () => ({ usePathname: () => "/chat/chat-1" }));

const roots: Array<Root> = [];

beforeEach(() => {
  // The panel's reads stay pending, as they are when the page hydrates.
  stubFetch().mockImplementation(() => new Promise<Response>(() => {}));
  // jsdom has no matchMedia. A wide desktop, as the server HTML assumes.
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: media.includes("min-width"),
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  act(() => {
    for (const root of roots.splice(0)) root.unmount();
  });
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function chatAt(root: string): ChatResponse {
  return {
    id: "chat-1",
    title: "Workspace Chat",
    visibility: "private",
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    modelSelection: null,
    projectId: null,
    workspace: { root, pin: null },
    workspaceGeneration: 1,
    archivedAt: null,
  };
}

/** Native buttons carry `disabled`; a section toggle stays focusable and
 *  carries `aria-disabled` instead. */
function isDisabled(button: HTMLElement) {
  return (
    button.hasAttribute("disabled") ||
    button.getAttribute("aria-disabled") === "true"
  );
}

it.each([
  { control: "Hide session details", region: "header" },
  { control: "Hide session details", region: "panel" },
  { control: "Environment", region: "panel" },
  { control: "Jobs", region: "panel" },
  { control: "Schedules", region: "panel" },
  { control: "Context", region: "panel" },
  { control: "Changes", region: "panel" },
  { control: "Copy path", region: "panel" },
  {
    control: "Copy path or locator",
    region: "panel",
    root: "machine://builder/srv/repo",
  },
])(
  "keeps $control in the $region disabled in the server HTML until hydration (#2392)",
  ({ control, region, root = "/srv/repo" }) => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(chatQueryKeys.infinite({ pinned: "exclude" }), {
      pages: [[chatAt(root)]],
      pageParams: [undefined],
    });

    const view = (
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <SessionDetailsProvider defaultOpen>
            <div data-testid="header">
              <SessionDetailsTrigger />
            </div>
            <div data-testid="panel">
              <SessionDetails layout={parseSessionDetailsLayout(undefined)} />
            </div>
          </SessionDetailsProvider>
        </SidebarProvider>
      </QueryClientProvider>
    );

    const host = document.createElement("div");
    // safe-html: renderToString of this file's constant view.
    host.innerHTML = renderToString(view);
    document.body.append(host);

    const find = () =>
      within(within(host).getByTestId(region)).getByRole("button", {
        // The Context toggle's demo chip is part of its name.
        name: new RegExp(`^${control}( ?demo)?$`, "iu"),
      });

    const button = find();
    const errors: Array<unknown> = [];

    // A click before hydration would only focus the button and be lost.
    expect(isDisabled(button)).toBe(true);

    act(() => {
      roots.push(
        hydrateRoot(host, view, {
          onRecoverableError: (error) => errors.push(error),
        }),
      );
    });

    expect(errors).toEqual([]);
    expect(find()).toBe(button);
    expect(isDisabled(button)).toBe(false);
  },
);
