import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";

import type {
  DeviceSummaryResponse,
  SessionResponse,
} from "@/lib/api/generated/models";
import { jsonResponse } from "@/lib/test-support/fetch-responses";
import AccountSettingsPage from "../account/page";

// The API stores the raw request header, so the stories show real ones.
const LINUX_CHROME =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

const MAC_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15";

/** The compact label of a timestamp, in the runner's own zone. */
const COMPACT_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \S+$/;

const CHROME_ON_LINUX: DeviceSummaryResponse = {
  browser: "Chrome",
  browserVersion: "142",
  os: "Linux",
  osVersion: null,
  deviceType: "desktop",
};

const SAFARI_ON_MAC: DeviceSummaryResponse = {
  browser: "Safari",
  browserVersion: "18",
  os: "macOS",
  osVersion: "10.15.7",
  deviceType: "desktop",
};

const currentSession: SessionResponse = {
  id: "local-session",
  current: true,
  createdAt: "2026-10-10T12:00:00Z",
  lastSeenAt: "2026-10-11T12:00:00Z",
  expires: "2026-12-11T12:00:00Z",
  ip: "192.0.2.10",
  userAgent: LINUX_CHROME,
  activityAt: "2026-10-11T12:00:00Z",
  activityIp: "2001:db8:85a3::8a2e:370:7334",
  activityUserAgent: LINUX_CHROME,
  device: CHROME_ON_LINUX,
  activityDevice: CHROME_ON_LINUX,
  passwordCheck: null,
};

const FIREFOX_ON_WINDOWS: DeviceSummaryResponse = {
  browser: "Firefox",
  browserVersion: "133",
  os: "Windows",
  osVersion: "10",
  deviceType: "desktop",
};

const otherSession: SessionResponse = {
  ...currentSession,
  id: "remote-session",
  current: false,
  ip: "198.51.100.10",
  userAgent: MAC_SAFARI,
  device: SAFARI_ON_MAC,
  activityAt: null,
  activityIp: null,
  activityUserAgent: null,
  activityDevice: null,
};

let sessions: Array<SessionResponse>;
let failSessions: boolean;

/** Ids whose sign-out the stubbed API refuses. */
let failRevokeIds: Set<string>;
let failBulk: boolean;
let failMe: boolean;
let name: string | null;

const meta = {
  title: "Settings/Account and Security",
  component: AccountSettingsPage,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
  beforeEach: () => {
    sessions = [currentSession, otherSession];
    failSessions = false;
    failRevokeIds = new Set();
    failBulk = false;
    failMe = false;
    name = "Example Owner";
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async (input) => {
      const request = input instanceof Request ? input : new Request(input);
      const url = new URL(request.url);

      if (url.pathname === "/auth/v1/me") {
        return failMe
          ? new Response(null, { status: 500 })
          : jsonResponse({
              id: "user-1",
              name,
              email: "owner@example.com",
              emailVerified: null,
              image: null,
            });
      }

      if (request.method === "GET" && url.pathname === "/auth/v1/sessions") {
        return failSessions
          ? new Response(null, { status: 500 })
          : jsonResponse({ sessions });
      }

      const single = url.pathname.match(/^\/auth\/v1\/sessions\/([^/]+)$/);

      if (request.method === "DELETE" && single) {
        const id = single[1];

        if (id === undefined || failRevokeIds.has(id))
          return new Response(null, { status: 500 });

        sessions = sessions.filter((session) => session.id !== id);

        return jsonResponse({ revokedCount: 1 });
      }

      if (
        request.method === "DELETE" &&
        url.pathname === "/auth/v1/sessions" &&
        url.searchParams.get("scope") === "others"
      ) {
        if (failBulk) return new Response(null, { status: 500 });
        sessions = [currentSession];

        return jsonResponse({ revokedCount: 1 });
      }

      throw new Error(
        `unrouted fetch in story: ${request.method} ${url.pathname}`,
      );
    };

    return () => {
      globalThis.fetch = originalFetch;
    };
  },
} satisfies Meta<typeof AccountSettingsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const list = await canvas.findByRole("list", { name: "Active sessions" });
    await expect(within(list).getByText("This session")).toBeVisible();
    await expect(within(list).getByText("Chrome 142 on Linux")).toBeVisible();
    await expect(within(list).getByText("Safari 18 on macOS")).toBeVisible();
    await expect(within(list).getByText("192.0.2.10")).toBeVisible();
    await expect(
      within(list).getByText("2001:db8:85a3::8a2e:370:7334"),
    ).toBeVisible();
    // Only the other session lacks activity; raw User-Agents stay folded.
    await expect(within(list).getAllByText("Not recorded")).toHaveLength(1);
    await expect(within(list).queryByText(LINUX_CHROME)).toBeNull();
    await expect(
      Array.from(list.querySelectorAll("time"), (time) => time.textContent),
    ).toEqual(
      Array.from({ length: 3 }, () => expect.stringMatching(COMPACT_TIME)),
    );
    await expect(list.querySelector("time")).toHaveAttribute(
      "datetime",
      "2026-10-11T12:00:00.000Z",
    );
    await expect(
      canvas.getByRole("link", { name: "Change password" }),
    ).toHaveAttribute("href", "/settings/account/password");
  },
};

export const Empty: Story = {
  beforeEach: () => {
    sessions = [];
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText("No active sessions to show."),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Sign out other sessions" }),
    ).toBeDisabled();
  },
};

/**
 * The raw User-Agent values stay folded under the device headline. Opening
 * a session's details shows both, and "Not recorded" for the activity that
 * session never had.
 *
 * @summary session details: raw User-Agent values on demand
 */
export const DetailsShowRawUserAgents: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const trigger = await canvas.findByRole("button", {
      name: "Details of Safari 18 on macOS",
    });

    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(trigger);
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(await canvas.findByText(MAC_SAFARI)).toBeVisible();
    await expect(canvas.getByText("Last active with")).toBeVisible();
  },
};

/**
 * A session whose last activity came from another browser than its sign-in
 * names the newest device in the headline, and its details show both
 * summaries beside their raw values.
 *
 * @summary different device at sign-in: both summaries in the details
 */
export const DifferentDeviceAtSignIn: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    sessions = [
      {
        ...currentSession,
        userAgent: MAC_SAFARI,
        device: SAFARI_ON_MAC,
      },
    ];
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(await canvas.findByText("Chrome 142 on Linux")).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Details of Chrome 142 on Linux" }),
    );
    await expect(
      await canvas.findByText("Signed in with: Safari 18 on macOS"),
    ).toBeVisible();
    await expect(
      canvas.getByText("Last active with: Chrome 142 on Linux"),
    ).toBeVisible();
  },
};

/**
 * A User-Agent that names no browser or system has a null summary: the
 * headline reads "Unknown device" and the raw value stays in the details.
 *
 * @summary unidentified User-Agent: "Unknown device"
 */
export const UnknownDevice: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    sessions = [
      {
        ...currentSession,
        userAgent: "curl/8.5.0",
        activityUserAgent: "curl/8.5.0",
        device: null,
        activityDevice: null,
      },
    ];
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(await canvas.findByText("Unknown device")).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Details of Unknown device" }),
    );
    await expect(await canvas.findAllByText("curl/8.5.0")).toHaveLength(2);
  },
};

export const SessionsUnavailable: Story = {
  beforeEach: () => {
    failSessions = true;
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText("Could not load sessions."),
    ).toBeVisible();
    await expect(canvas.queryByText("No active sessions to show.")).toBeNull();
    failSessions = false;
    await userEvent.click(
      canvas.getByRole("button", { name: "Retry sessions" }),
    );
    await expect(await canvas.findByText("This session")).toBeVisible();
  },
};

export const NoName: Story = {
  beforeEach: () => {
    name = null;
  },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText("Not set"),
    ).toBeVisible();
  },
};

export const ProfileUnavailable: Story = {
  beforeEach: () => {
    failMe = true;
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText("Could not load your account."),
    ).toBeVisible();
    failMe = false;
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(await canvas.findByText("Example Owner")).toBeVisible();
  },
};

async function confirmSingle(
  canvasElement: HTMLElement,
  headline = "Safari 18 on macOS",
) {
  const button = await within(canvasElement).findByRole("button", {
    name: `Sign out session on ${headline}`,
  });

  await userEvent.click(button);

  const dialog = await screen.findByRole("alertdialog", {
    name: "Sign out this other session?",
  });

  await userEvent.click(
    within(dialog).getByRole("button", { name: "Sign out session" }),
  );
}

export const Revoked: Story = {
  play: async ({ canvasElement }) => {
    await confirmSingle(canvasElement);
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("This session")).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Sign out other sessions" }),
    ).toBeDisabled();
  },
};

/**
 * A refused sign-out shows its message inside that session's own row, tied to
 * the row's button, and leaves the other rows and the list untouched.
 *
 * @summary single sign-out fails: the error is in that row
 */
export const RevocationFailed: Story = {
  beforeEach: () => {
    failRevokeIds.add("remote-session");
  },
  play: async ({ canvasElement }) => {
    await confirmSingle(canvasElement);
    const canvas = within(canvasElement);

    const row = within(
      canvas.getByRole("listitem", { name: "Safari 18 on macOS" }),
    );

    await expect(
      await row.findByText("Could not sign out this session. Try again."),
    ).toBeVisible();
    await expect(
      row.getByRole("button", {
        name: "Sign out session on Safari 18 on macOS",
      }),
    ).toHaveAccessibleDescription(
      "Could not sign out this session. Try again.",
    );
    await expect(canvas.getByText("This session")).toBeVisible();
  },
};

/**
 * With two other sessions, one sign-out fails and one succeeds: the failure
 * stays in its own row after the other row leaves, and retrying that row
 * clears it.
 *
 * @summary two sign-outs, one fails: only that row shows an error until retried
 */
export const OneOfTwoRevocationsFails: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    sessions = [
      currentSession,
      otherSession,
      { ...otherSession, id: "remote-session-2", device: FIREFOX_ON_WINDOWS },
    ];
    failRevokeIds.add("remote-session");
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const failure = "Could not sign out this session. Try again.";

    await confirmSingle(canvasElement);

    const safari = () =>
      within(canvas.getByRole("listitem", { name: "Safari 18 on macOS" }));

    await expect(await safari().findByText(failure)).toBeVisible();

    await confirmSingle(canvasElement, "Firefox 133 on Windows");
    await waitFor(() =>
      expect(canvas.queryByText("Firefox 133 on Windows")).toBeNull(),
    );
    await expect(safari().getByText(failure)).toBeVisible();

    failRevokeIds.clear();
    await confirmSingle(canvasElement);
    await waitFor(() =>
      expect(canvas.queryByText("Safari 18 on macOS")).toBeNull(),
    );
    await expect(canvas.queryByText(failure)).toBeNull();
  },
};

/**
 * "Sign out other sessions" failing is about no one row, so its message stays
 * with the list, and no row shows an error.
 *
 * @summary bulk sign-out fails: a list-level message only
 */
export const BulkRevocationFailed: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    failBulk = true;
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(
      await canvas.findByRole("button", { name: "Sign out other sessions" }),
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Sign out other sessions?",
    });

    await userEvent.click(
      within(dialog).getByRole("button", { name: "Sign out other sessions" }),
    );

    await expect(
      await canvas.findByText(
        "Could not sign out the other sessions. Try again.",
      ),
    ).toBeVisible();
    await expect(
      canvas.queryByText("Could not sign out this session. Try again."),
    ).toBeNull();
  },
};

export const BulkRevoked: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const button = canvas.getByRole("button", {
      name: "Sign out other sessions",
    });

    await canvas.findByText("This session");
    await userEvent.click(button);

    const dialog = within(
      await screen.findByRole("alertdialog", {
        name: "Sign out other sessions?",
      }),
    );

    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(button).toBeEnabled();
    await expect(canvas.getByText("Safari 18 on macOS")).toBeVisible();

    await userEvent.click(button);

    const reopened = within(
      await screen.findByRole("alertdialog", {
        name: "Sign out other sessions?",
      }),
    );

    await userEvent.click(
      reopened.getByRole("button", { name: "Sign out other sessions" }),
    );
    await expect(button).toBeDisabled();
    await expect(canvas.getByText("This session")).toBeVisible();
  },
};
