import { useQueryClient } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor } from "storybook/test";

import { Button } from "@workspace/ui/components/button";

import type { SessionResponse } from "@/lib/api/generated/models";
import { jsonResponse } from "@/lib/test-support/fetch-responses";

import { authQueryKeys, useCurrentSession } from "@/lib/services/auth/queries";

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

/** The banner beside a marker that renders only once the same session query
 *  has answered, so a story can tell "no warning" from "not loaded yet", and
 *  a control that stands in for a successful password change. */
function BannerWithSession() {
  const session = useCurrentSession();
  const client = useQueryClient();

  return (
    <div>
      <WeakPasswordBanner />
      {session.isSuccess ? <p>Session loaded</p> : null}
      <Button
        onClick={() => {
          current = { ...current, passwordCheck: null };
          void client.invalidateQueries({ queryKey: authQueryKeys.sessions });
        }}
      >
        Change password now
      </Button>
    </div>
  );
}

const meta = {
  component: WeakPasswordBanner,
  tags: ["autodocs"],
  render: () => <BannerWithSession />,
  beforeEach: () => {
    current = session;
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async (input) => {
      const request = input instanceof Request ? input : new Request(input);
      const { pathname } = new URL(request.url);

      if (pathname === "/auth/v1/sessions/current") {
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
 * A compliant sign-in shows nothing, and the page says so only after the
 * session has loaded.
 *
 * @summary no warning on the session: no banner
 */
export const NoWarning: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("Session loaded")).toBeVisible();
    await expect(canvas.queryByRole("alert")).toBeNull();
  },
};

/**
 * A password change invalidates the session query; the refreshed session has
 * no warning and the banner goes.
 *
 * @summary after a password change: the banner is removed
 */
export const HiddenAfterPasswordChange: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    current = { ...session, passwordCheck: "breached" };
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("alert")).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Change password now" }),
    );
    await waitFor(() => expect(canvas.queryByRole("alert")).toBeNull());
  },
};

/**
 * On the password page itself the link to that page would go nowhere, so the
 * warning stays without it.
 *
 * @summary on the password page: the warning without its link
 */
export const OnPasswordPage: Story = {
  tags: ["ai-generated"],
  parameters: {
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/settings/account/password" },
    },
  },
  beforeEach: () => {
    current = { ...session, passwordCheck: "breached" };
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("alert")).toBeVisible();
    await expect(
      canvas.queryByRole("link", { name: "Change password" }),
    ).toBeNull();
  },
};
