import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, screen, userEvent, within } from "storybook/test";

import type { SessionResponse } from "@/lib/api/generated/models";
import { jsonResponse } from "@/lib/test-support/fetch-responses";
import AccountSettingsPage from "../account/page";

const currentSession: SessionResponse = {
  id: "local-session",
  current: true,
  createdAt: "2026-10-10T12:00:00Z",
  lastSeenAt: "2026-10-11T12:00:00Z",
  expires: "2026-12-11T12:00:00Z",
  ip: "192.0.2.10",
  userAgent: "Chrome on Linux",
  activityAt: "2026-10-11T12:00:00Z",
  activityIp: "192.0.2.11",
  activityUserAgent: "Chrome on Linux",
};

const otherSession: SessionResponse = {
  ...currentSession,
  id: "remote-session",
  current: false,
  ip: "198.51.100.10",
  userAgent: "Safari on macOS",
  activityAt: null,
  activityIp: null,
  activityUserAgent: null,
};

let sessions: Array<SessionResponse>;
let failSessions: boolean;
let failRevoke: boolean;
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
    failRevoke = false;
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

      if (
        request.method === "DELETE" &&
        url.pathname === "/auth/v1/sessions/remote-session"
      ) {
        if (failRevoke) return new Response(null, { status: 500 });
        sessions = [currentSession];

        return jsonResponse({ revokedCount: 1 });
      }

      if (
        request.method === "DELETE" &&
        url.pathname === "/auth/v1/sessions" &&
        url.searchParams.get("scope") === "others"
      ) {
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
    await expect(within(list).getByText("192.0.2.10")).toBeVisible();
    await expect(within(list).getByText("192.0.2.11")).toBeVisible();
    await expect(within(list).getAllByText("Not recorded")).toHaveLength(3);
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

async function confirmSingle(canvasElement: HTMLElement) {
  const button = await within(canvasElement).findByRole("button", {
    name: "Sign out session 2",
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

export const RevocationFailed: Story = {
  beforeEach: () => {
    failRevoke = true;
  },
  play: async ({ canvasElement }) => {
    await confirmSingle(canvasElement);
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText(
        "Could not sign out the selected sessions. Try again.",
      ),
    ).toBeVisible();
    await expect(canvas.getByText("Safari on macOS")).toBeVisible();
    await expect(canvas.getByText("This session")).toBeVisible();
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
    await expect(canvas.getByText("Safari on macOS")).toBeVisible();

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
