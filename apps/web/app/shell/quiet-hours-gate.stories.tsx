import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { usePathname } from "@storybook/nextjs-vite/navigation.mock";
import { useEffect, useRef, useState } from "react";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { vi, type Mock } from "vitest";

import type {
  CurrentUserResponse,
  PersonalizationResponse,
  QuietHoursResponse,
} from "@/lib/api/generated/models";
import {
  quietHoursQueryKeys,
  useQuietHoursQuery,
} from "@/lib/services/quiet-hours/queries";
import { personalizationQueryKeys } from "@/lib/services/personalization/queries";
import { jsonResponse, stubFetch } from "@/lib/test-support/fetch-stub";

import { QuietHoursGate } from "./quiet-hours-gate";

// No hook mocking: the real quiet-hours, personalization and account queries
// run against a stubbed globalThis.fetch. The stories read the device clock
// themselves, so each window is built around "now" instead of a fixed time.
let fetchMock: Mock<typeof fetch>;
let quietHours: () => Response;

const me: CurrentUserResponse = {
  id: "user-1",
  name: "Leonid Meleshin",
  email: "leo@example.com",
  emailVerified: null,
  image: null,
  canAccessAdministration: false,
};

const personalization: PersonalizationResponse = {
  preferredName: "Leo",
  about: null,
  responsePreferences: null,
  enabled: true,
  shareAccountIdentity: false,
};

/** A window of `before` minutes ago to `after` minutes ahead, wrapped past
 *  midnight as the API stores a crossing window. */
function windowAround(before: number, after: number): QuietHoursResponse {
  const now = new Date();
  const minute = now.getHours() * 60 + now.getMinutes();

  return {
    window: {
      startMinute: (minute - before + 1440) % 1440,
      endMinute: (minute + after) % 1440,
    },
  };
}

const inside = () => windowAround(60, 60);
const outside = () => windowAround(-120, 180);

function setVisibility(state: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
  // Bubbles like the browser's event, so TanStack's window listener sees it.
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
}

let personalizationRead: () => Promise<Response>;

/**
 * Reports the reads the gate depends on. It updates from an effect, and its
 * effect runs after the gate's own in the same commit, so once it reports a
 * settled read the gate has already decided and the notice has opened if it
 * was going to.
 */
function ReadState() {
  // The same query hook as the gate: both observers are notified in one
  // batch, so the probe never commits a settled read before the gate does.
  const { status } = useQuietHoursQuery();

  const fetching = useIsFetching();
  const node = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!node.current) return;

    node.current.dataset.fetching = String(fetching);
    node.current.dataset.quietHours = status;
  }, [fetching, status]);

  return <span ref={node} hidden data-testid="read-state" />;
}

/** Waits until the quiet-hours read has settled and only `pending` other
 *  reads remain, so an absent dialog proves the gate decided "no". */
async function readSettled(
  canvas: Canvas,
  pending = 0,
  quietHours: RegExp = /^(success|error)$/,
) {
  await waitFor(() => {
    const state = canvas.getByTestId("read-state");

    expect(state.dataset.quietHours).toMatch(quietHours);
    expect(state.dataset.fetching).toBe(String(pending));
  });
}

const meta = {
  component: QuietHoursGate,
  tags: ["autodocs"],
  // The render below supplies the page the gate wraps.
  args: { children: null },
  parameters: { layout: "fullscreen" },
  render: () => (
    <>
      <QuietHoursGate>
        <main>
          <h1>Signed-in page</h1>
          <p>Page content</p>
        </main>
      </QuietHoursGate>
      <ReadState />
    </>
  ),
  beforeEach: () => {
    quietHours = () => jsonResponse(inside());
    personalizationRead = async () => jsonResponse(personalization);
    fetchMock = stubFetch();
    fetchMock.mockImplementation(async (input) => {
      const request = input instanceof Request ? input : new Request(input);
      const { pathname } = new URL(request.url);

      if (pathname === "/api/v1/me/quiet-hours") return quietHours();

      if (pathname === "/api/v1/me/personalization")
        return personalizationRead();

      if (pathname === "/auth/v1/me") return jsonResponse(me);

      throw new Error(`unrouted fetch in story: ${pathname}`);
    });

    return () => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      Reflect.deleteProperty(document, "visibilityState");
    };
  },
} satisfies Meta<typeof QuietHoursGate>;

export default meta;

type Story = StoryObj<typeof meta>;

type Canvas = Parameters<NonNullable<Story["play"]>>[0]["canvas"];

/**
 * Inside the window the notice covers the page: a moon, a heading and subline
 * drawn from the greeting engine, and two actions. "Open Stead anyway" has
 * focus, and the page stays rendered underneath.
 *
 * @summary the notice over a signed-in page inside quiet hours
 */
export const InsideWindow: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    const dialog = await canvas.findByRole("dialog");

    await expect(dialog).toBeVisible();
    // The line waits for the name, so the heading fills in after the dialog.
    await waitFor(() =>
      expect(canvas.getByRole("heading", { level: 2 })).not.toHaveTextContent(
        /^\s*$/,
      ),
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Open Stead anyway" }),
      ).toHaveFocus(),
    );
    await expect(
      canvas.getByRole("link", { name: "Adjust quiet hours" }),
    ).toHaveAttribute("href", "/settings/wellbeing");
    await expect(canvas.getByText("Page content")).toBeInTheDocument();
  },
};

/**
 * Outside the window nothing covers the page.
 *
 * @summary no notice outside quiet hours
 */
export const OutsideWindow: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    quietHours = () => jsonResponse(outside());
  },
  play: async ({ canvas }) => {
    await readSettled(canvas);
    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();
    await expect(canvas.getByText("Page content")).toBeVisible();
  },
};

/**
 * An owner with no window never sees the notice.
 *
 * @summary no notice without a window
 */
export const NoWindow: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    quietHours = () => jsonResponse({ window: null });
  },
  play: async ({ canvas }) => {
    await readSettled(canvas);
    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();
  },
};

/**
 * A failed read fails open: no notice, and the page is usable.
 *
 * @summary a failed read shows no notice
 */
export const FailedRead: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    quietHours = () => new Response(null, { status: 500 });
  },
  play: async ({ canvas }) => {
    await readSettled(canvas);
    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();
    await expect(canvas.getByText("Page content")).toBeVisible();
  },
};

/**
 * The Wellbeing page is exempt, so an owner who came to adjust is not blocked
 * from adjusting.
 *
 * @summary the Wellbeing page is never covered
 */
export const WellbeingPageExempt: Story = {
  tags: ["ai-generated"],
  parameters: { nextjs: { navigation: { pathname: "/settings/wellbeing" } } },
  play: async ({ canvas }) => {
    await readSettled(canvas);
    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();
  },
};

/**
 * "Open Stead anyway" closes the notice, and it stays closed while the page
 * stays visible.
 *
 * @summary open anyway closes the notice
 */
export const OpenAnyway: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Open Stead anyway" }),
    );

    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();
    await expect(canvas.getByText("Page content")).toBeVisible();
  },
};

/**
 * "Adjust quiet hours" is a link to Wellbeing and does not dismiss the notice.
 *
 * @summary adjust does not dismiss the notice
 */
export const AdjustDoesNotDismiss: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("link", { name: "Adjust quiet hours" }),
    );

    await expect(canvas.getByRole("dialog")).toBeVisible();
  },
};

/**
 * Opening anyway lasts only while the page stays visible: hiding the page and
 * coming back inside the window shows the notice again.
 *
 * @summary the notice returns after the page was hidden
 */
export const ReturnsAfterHiding: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Open Stead anyway" }),
    );
    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();

    setVisibility("hidden");
    setVisibility("visible");

    await expect(await canvas.findByRole("dialog")).toBeVisible();
  },
};

/**
 * A window that begins while the page is hidden shows the notice on return:
 * at 22:50 the page is outside 23:00 to 07:00, and at 23:10 it is inside.
 *
 * @summary a window that began while the page was hidden
 */
export const BeganWhileHidden: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 24, 22, 50) });
    quietHours = () =>
      jsonResponse({ window: { startMinute: 23 * 60, endMinute: 7 * 60 } });
  },
  play: async ({ canvas }) => {
    await readSettled(canvas);
    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();

    setVisibility("hidden");
    vi.setSystemTime(new Date(2026, 10, 24, 23, 10));
    setVisibility("visible");

    await expect(await canvas.findByRole("dialog")).toBeVisible();
  },
};

/**
 * A close that skips the prevented `cancel`, as Escape does before the page
 * has had a click or key, reopens the notice: "Open Stead anyway" stays the
 * one way past.
 *
 * @summary a forced close reopens the notice
 */
export const ForcedCloseReopens: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    const dialog = await canvas.findByRole("dialog");

    if (!(dialog instanceof HTMLDialogElement)) {
      throw new Error("expected the notice to be a <dialog>");
    }

    dialog.close();

    await waitFor(() => expect(dialog.open).toBe(true));
  },
};

/** Saves a window into the query cache, as the Wellbeing page does. */
function SaveWindowButton({ window }: QuietHoursResponse) {
  const queryClient = useQueryClient();

  return (
    <button
      type="button"
      onClick={() =>
        queryClient.setQueryData(quietHoursQueryKeys.mine(), { window })
      }
    >
      Save window
    </button>
  );
}

/**
 * A window saved while the page stays open is tested against the clock of
 * that moment, not the clock read on load: at 22:50 there is no window, and a
 * 23:00 to 07:00 window saved at 23:10 shows the notice.
 *
 * @summary a window saved later reads the current clock
 */
export const SavedWindowReadsClock: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 24, 22, 50) });
    quietHours = () => jsonResponse({ window: null });
  },
  render: () => (
    <QuietHoursGate>
      <main>
        <SaveWindowButton
          window={{ startMinute: 23 * 60, endMinute: 7 * 60 }}
        />
      </main>
    </QuietHoursGate>
  ),
  play: async ({ canvas }) => {
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(0));

    vi.setSystemTime(new Date(2026, 10, 24, 23, 10));
    await userEvent.click(canvas.getByRole("button", { name: "Save window" }));

    await expect(await canvas.findByRole("dialog")).toBeVisible();
  },
};

/**
 * A refetch that fails after a good read fails open like a first read: the
 * cached window no longer shows the notice.
 *
 * @summary a failed refetch shows no notice
 */
export const FailedRefetch: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Open Stead anyway" }),
    );
    quietHours = () => new Response(null, { status: 500 });

    const reads = () =>
      fetchMock.mock.calls.filter(([input]) =>
        String(input instanceof Request ? input.url : input).endsWith(
          "/api/v1/me/quiet-hours",
        ),
      ).length;

    const before = reads();

    setVisibility("hidden");
    setVisibility("visible");

    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    await readSettled(canvas, 0, /^error$/);

    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();
  },
};

let releaseName: () => void = () => {};

/**
 * Inside the window, the notice waits for the name before it opens, so its
 * heading is never empty.
 *
 * @summary the notice opens once the name loads
 */
export const WaitsForName: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    personalizationRead = () =>
      new Promise((resolve) => {
        releaseName = () => resolve(jsonResponse(personalization));
      });
  },
  play: async ({ canvas }) => {
    // The held name read is the one still pending.
    await readSettled(canvas, 1);
    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();

    releaseName();

    const dialog = await canvas.findByRole("dialog");

    await expect(within(dialog).getByRole("heading")).not.toHaveTextContent(
      /^\s*$/,
    );
  },
};

/**
 * After "Open Stead anyway", focus returns to where the owner was, such as
 * the Chat composer they left on return.
 *
 * @summary dismissal restores focus
 */
export const RestoresFocus: Story = {
  tags: ["ai-generated"],
  render: () => (
    <QuietHoursGate>
      <main>
        <h1>Signed-in page</h1>
        <input aria-label="Composer" />
      </main>
    </QuietHoursGate>
  ),
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Open Stead anyway" }),
    );

    const composer = canvas.getByRole("textbox", { name: "Composer" });

    composer.focus();
    setVisibility("hidden");
    setVisibility("visible");

    await userEvent.click(
      await canvas.findByRole("button", { name: "Open Stead anyway" }),
    );

    await waitFor(() => expect(composer).toHaveFocus());
  },
};

/** Seeds the name the notice can open from before the network answers. */
function CachedName() {
  const queryClient = useQueryClient();

  useState(() =>
    queryClient.setQueryData(personalizationQueryKeys.mine(), personalization),
  );

  return null;
}

/**
 * A notice opened from a cached name keeps its line when the refetch returns
 * a different name.
 *
 * @summary the heading holds while the notice is open
 */
export const KeepsLineWhileOpen: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    // Roll 0 draws a heading with the name; one heading in the pool has none.
    const roll = vi.spyOn(Math, "random").mockReturnValue(0);

    personalizationRead = () =>
      new Promise((resolve) => {
        releaseName = () =>
          resolve(jsonResponse({ ...personalization, preferredName: "Bea" }));
      });

    return () => roll.mockRestore();
  },
  render: () => (
    <>
      <CachedName />
      <QuietHoursGate>
        <main>
          <h1>Signed-in page</h1>
        </main>
      </QuietHoursGate>
      <ReadState />
    </>
  ),
  play: async ({ canvas }) => {
    const dialog = await canvas.findByRole("dialog");
    const heading = within(dialog).getByRole("heading");

    await expect(heading).toHaveTextContent("Leo");

    releaseName();
    await readSettled(canvas);

    await expect(heading).toHaveTextContent("Leo");
  },
};

/**
 * A signed-in page whose link moves to a Chat, as in-app navigation does: the
 * gate stays mounted and only the path changes.
 */
function NavigablePage() {
  const [, setPath] = useState("/");

  return (
    <>
      <QuietHoursGate>
        <main>
          <p>Page content</p>
          <button
            type="button"
            onClick={() => {
              usePathname.mockReturnValue("/chat/chat-1");
              setPath("/chat/chat-1");
            }}
          >
            Go to Chat
          </button>
        </main>
      </QuietHoursGate>
      <ReadState />
    </>
  );
}

/**
 * A window that begins while the page stays visible shows the notice on the
 * next in-app navigation: at 22:50 there is no notice, and moving to a Chat at
 * 23:10 inside a 23:00 to 07:00 window shows it.
 *
 * @summary in-app navigation reads the current clock
 */
export const NavigationReadsClock: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 24, 22, 50) });
    quietHours = () =>
      jsonResponse({ window: { startMinute: 23 * 60, endMinute: 7 * 60 } });

    return () => usePathname.mockRestore();
  },
  render: () => <NavigablePage />,
  play: async ({ canvas }) => {
    await readSettled(canvas);
    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();

    vi.setSystemTime(new Date(2026, 10, 24, 23, 10));
    await userEvent.click(canvas.getByRole("button", { name: "Go to Chat" }));

    await expect(await canvas.findByRole("dialog")).toBeVisible();
  },
};

/**
 * "Open Stead anyway" lasts across in-app navigation while the page stays
 * visible: moving to a Chat inside the window shows no notice.
 *
 * @summary open anyway lasts across in-app navigation
 */
export const OpenAnywayAcrossNavigation: Story = {
  tags: ["ai-generated"],
  beforeEach: () => () => usePathname.mockRestore(),
  render: () => <NavigablePage />,
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Open Stead anyway" }),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Go to Chat" }));
    await readSettled(canvas);

    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();
  },
};
