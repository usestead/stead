import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { vi, type Mock } from "vitest";

import { Toaster } from "@workspace/ui/components/sonner";

import type { QuietHoursWindow } from "@/lib/services/quiet-hours/types";
import {
  emptyResponse,
  jsonResponse,
  stubFetch,
} from "@/lib/test-support/fetch-stub";

import { WellbeingSection } from "./wellbeing-section";

// No hook mocking: the real quiet-hours query and mutations run against a
// stubbed globalThis.fetch, which keeps the window the stories "store". An
// unrouted request fails the story.
const ROUTE = "/api/v1/me/quiet-hours";

const NIGHT: QuietHoursWindow = { startMinute: 23 * 60, endMinute: 7 * 60 };
const WORKDAY: QuietHoursWindow = { startMinute: 9 * 60, endMinute: 17 * 60 };

let fetchMock: Mock<typeof fetch>;
let stored: QuietHoursWindow | null;
let failSave: boolean;
let holdLoad: boolean;
let releaseLoad: () => void;

function requestOf(input: RequestInfo | URL) {
  return input instanceof Request ? input : new Request(input);
}

/** The JSON body of every PUT sent so far, in order. */
function putBodies(): Promise<Array<unknown>> {
  return Promise.all(
    fetchMock.mock.calls
      .map(([input]) => requestOf(input))
      .filter((request) => request.method === "PUT")
      .map((request) => request.clone().json()),
  );
}

function methodsSent() {
  return fetchMock.mock.calls.map(([input]) => requestOf(input).method);
}

const meta = {
  component: WellbeingSection,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
  render: () => (
    <>
      <Toaster />
      <WellbeingSection />
    </>
  ),
  beforeEach: () => {
    stored = null;
    failSave = false;
    holdLoad = false;
    releaseLoad = () => {};

    fetchMock = stubFetch();
    fetchMock.mockImplementation(async (input) => {
      const request = requestOf(input);

      if (new URL(request.url).pathname !== ROUTE) {
        throw new Error(`unrouted fetch in story: ${request.url}`);
      }

      if (request.method === "GET") {
        if (holdLoad) {
          await new Promise<void>((resolve) => {
            releaseLoad = resolve;
          });
        }

        return jsonResponse({ window: stored });
      }

      if (failSave) return new Response(null, { status: 500 });

      if (request.method === "PUT") {
        stored = await request.clone().json();

        return jsonResponse({ window: stored });
      }

      stored = null;

      return emptyResponse(204);
    });

    return () => {
      vi.unstubAllGlobals();
    };
  },
} satisfies Meta<typeof WellbeingSection>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * While the window loads, the card shows its title and description over a
 * placeholder and no switch, because there is no setting to show yet.
 *
 * @summary the loading card
 */
export const Loading: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    holdLoad = true;
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Quiet hours")).toBeVisible();
    await expect(canvas.queryByRole("switch")).not.toBeInTheDocument();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    releaseLoad();

    await expect(
      await canvas.findByRole("switch", { name: "Quiet hours" }),
    ).toBeVisible();
  },
};

/**
 * With no window, the switch is off and no row of times shows.
 *
 * @summary quiet hours off
 */
export const Off: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("switch", { name: "Quiet hours" }),
    ).not.toBeChecked();
    await expect(canvas.queryByText("From")).not.toBeInTheDocument();
  },
};

/**
 * A window across midnight shows both times, the "next day" hint after the
 * end, and a summary of its length.
 *
 * @summary a window that crosses midnight
 */
export const CrossingMidnight: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    stored = NIGHT;
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("switch", { name: "Quiet hours" }),
    ).toBeChecked();
    await expect(
      canvas.getByRole("combobox", { name: "From" }),
    ).toHaveTextContent(/11:00\s?PM/);
    await expect(
      canvas.getByRole("combobox", { name: "To" }),
    ).toHaveTextContent(/7:00\s?AM/);
    await expect(canvas.getByText("next day")).toBeVisible();
    await expect(canvas.getByText("Every day, 8 h")).toBeVisible();
  },
};

/**
 * A window inside one day has no "next day" hint.
 *
 * @summary a same-day window
 */
export const SameDay: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    stored = WORKDAY;
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("Every day, 8 h")).toBeVisible();
    await expect(canvas.queryByText("next day")).not.toBeInTheDocument();
  },
};

/**
 * Switching on from no window saves 23:00 to 07:00 at once, shows the row, and
 * toasts the save.
 *
 * @summary first switch-on sets the default window
 */
export const SwitchOn: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("switch", { name: "Quiet hours" }),
    );

    await expect(await canvas.findByText("Every day, 8 h")).toBeVisible();
    await expect(await putBodies()).toEqual([
      { startMinute: 1380, endMinute: 420 },
    ]);
    await expect(
      await within(document.body).findByText("Quiet hours updated"),
    ).toBeInTheDocument();
  },
};

/**
 * Switching off deletes the window and hides the row.
 *
 * @summary switch-off clears the window
 */
export const SwitchOff: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    stored = NIGHT;
  },
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("switch", { name: "Quiet hours" }),
    );

    await waitFor(() => expect(methodsSent()).toContain("DELETE"));
    await expect(canvas.queryByText("From")).not.toBeInTheDocument();
    await expect(stored).toBeNull();
  },
};

/**
 * Picking a new end saves both bounds at once. The options are in 15-minute
 * steps, and the summary follows the new length.
 *
 * @summary changing a time saves immediately
 */
export const ChangeEnd: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    stored = NIGHT;
  },
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole("combobox", { name: "To" }));
    await userEvent.click(
      await screen.findByRole("option", { name: /^6:30\s?AM$/ }),
    );

    await expect(
      await canvas.findByText("Every day, 7 h 30 min"),
    ).toBeVisible();
    await expect(await putBodies()).toEqual([
      { startMinute: 1380, endMinute: 390 },
    ]);
  },
};

/**
 * The option equal to the other bound is disabled, so a window with the same
 * start and end cannot be picked.
 *
 * @summary equal bounds cannot be chosen
 */
export const EqualBoundDisabled: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    stored = NIGHT;
  },
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole("combobox", { name: "To" }));

    await expect(
      await screen.findByRole("option", { name: /^11:00\s?PM$/ }),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(
      screen.getByRole("option", { name: /^10:45\s?PM$/ }),
    ).not.toHaveAttribute("aria-disabled", "true");
  },
};

/**
 * A rejected save returns the controls to the stored window and toasts the
 * failure.
 *
 * @summary a failed save rolls back
 */
export const SaveFails: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    stored = NIGHT;
    failSave = true;
  },
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole("combobox", { name: "To" }));
    await userEvent.click(
      await screen.findByRole("option", { name: /^6:30\s?AM$/ }),
    );

    await expect(
      await within(document.body).findByText("Couldn't update quiet hours"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(canvas.getByRole("combobox", { name: "To" })).toHaveTextContent(
        /7:00\s?AM/,
      ),
    );
    await expect(stored).toEqual(NIGHT);
  },
};
