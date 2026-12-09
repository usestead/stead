import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor } from "storybook/test";
import { vi, type Mock } from "vitest";

import type {
  CurrentUserResponse,
  PersonalizationResponse,
  QuietHoursResponse,
} from "@/lib/api/generated/models";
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
  document.dispatchEvent(new Event("visibilitychange"));
}

const meta = {
  component: QuietHoursGate,
  tags: ["autodocs"],
  // The render below supplies the page the gate wraps.
  args: { children: null },
  parameters: { layout: "fullscreen" },
  render: () => (
    <QuietHoursGate>
      <main>
        <h1>Signed-in page</h1>
        <p>Page content</p>
      </main>
    </QuietHoursGate>
  ),
  beforeEach: () => {
    quietHours = () => jsonResponse(inside());
    fetchMock = stubFetch();
    fetchMock.mockImplementation(async (input) => {
      const request = input instanceof Request ? input : new Request(input);
      const { pathname } = new URL(request.url);

      if (pathname === "/api/v1/me/quiet-hours") return quietHours();

      if (pathname === "/api/v1/me/personalization") {
        return jsonResponse(personalization);
      }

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
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(0));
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
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(0));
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
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(0));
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
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(0));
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
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(0));
    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();

    setVisibility("hidden");
    vi.setSystemTime(new Date(2026, 10, 24, 23, 10));
    setVisibility("visible");

    await expect(await canvas.findByRole("dialog")).toBeVisible();
  },
};
