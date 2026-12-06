import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, waitFor } from "storybook/test";

import type { SessionResponse } from "@/lib/api/generated/models";
import { jsonResponse } from "@/lib/test-support/fetch-responses";

import { WeakPasswordBanner } from "./weak-password-banner";

const session: SessionResponse = {
  id: "local-session",
  current: true,
  createdAt: "2026-10-10T12:00:00Z",
  lastSeenAt: "2026-10-11T12:00:00Z",
  expires: "2026-12-11T12:00:00Z",
  ip: "192.0.2.10",
  userAgent: null,
  activityAt: null,
  activityIp: null,
  activityUserAgent: null,
  device: null,
  activityDevice: null,
  passwordCheck: null,
};

let current: SessionResponse;
let requested: boolean;

const meta = {
  component: WeakPasswordBanner,
  tags: ["autodocs"],
  beforeEach: () => {
    current = session;
    requested = false;
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async (input) => {
      const request = input instanceof Request ? input : new Request(input);
      const { pathname } = new URL(request.url);

      if (pathname === "/auth/v1/sessions/current") {
        requested = true;

        return jsonResponse(current);
      }

      throw new Error(`unrouted fetch in story: ${pathname}`);
    };

    return () => {
      globalThis.fetch = originalFetch;
    };
  },
} satisfies Meta<typeof WeakPasswordBanner>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * A sign-in with a password found in known breaches shows a status over the
 * page, with the reason and a link to the password page.
 *
 * @summary breached sign-in password: warning with a link to change it
 */
export const Breached: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    current = { ...session, passwordCheck: "breached" };
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "It appears in known data breaches.",
    );
    await expect(
      canvas.getByRole("link", { name: "Change password" }),
    ).toHaveAttribute("href", "/settings/account/password");
  },
};

/**
 * Each failed rule names its own reason, so the owner knows what to change.
 *
 * @summary context-word sign-in password: its own reason
 */
export const ContextWord: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    current = { ...session, passwordCheck: "context_word" };
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "It contains a word from your name, your email, or the service name.",
    );
  },
};

/**
 * A compliant sign-in, or one whose warning a password change cleared, shows
 * nothing.
 *
 * @summary no warning on the session: no banner
 */
export const NoWarning: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await waitFor(() => expect(requested).toBe(true));
    await expect(canvas.queryByRole("alert")).toBeNull();
  },
};
