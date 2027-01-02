import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import type { TelegramChannelResponse } from "@/lib/api/generated/models";

import { TelegramSection } from "./telegram-section";

const NOT_LINKED: TelegramChannelResponse = {
  available: true,
  botUsername: "stead_bot",
  link: null,
};

const LINKED: TelegramChannelResponse = {
  ...NOT_LINKED,
  link: { displayName: "@ann", createdAt: "2026-12-31T00:00:00.000Z" },
};

const LINK_URL = "https://t.me/stead_bot?start=AAAAAAAAAAAAAAAAAAAAAA";

/** The API of the channel. A story changes what the next reads answer. */
const api = {
  channel: NOT_LINKED,
  failing: new Set<string>(),
  expiresAt: "",
  requests: fn<(request: string) => void>(),
};

const respond: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const route = `${request.method} ${new URL(request.url).pathname}`;
  api.requests(route);

  if (api.failing.has(route)) return new Response(null, { status: 500 });

  if (request.method === "POST")
    return Response.json({ url: LINK_URL, expiresAt: api.expiresAt });

  if (request.method === "DELETE") {
    api.channel = NOT_LINKED;

    return new Response(null, { status: 204 });
  }

  return Response.json(api.channel);
};

const ROUTE = "/api/v1/me/telegram";
const READ = `GET ${ROUTE}`;
const CREATE = `POST ${ROUTE}/link-codes`;
const REMOVE = `DELETE ${ROUTE}/link`;

const meta = {
  component: TelegramSection,
  tags: ["autodocs"],
  beforeEach: () => {
    const original = globalThis.fetch;
    globalThis.fetch = respond;
    api.channel = NOT_LINKED;
    api.failing.clear();
    api.expiresAt = new Date(Date.now() + 600_000).toISOString();
    api.requests.mockClear();

    return () => {
      globalThis.fetch = original;
    };
  },
  decorators: [
    (Story) => (
      <QueryClientProvider
        client={
          // The stale time of the app: a read of a minute ago counts as fresh.
          new QueryClient({
            defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
          })
        }
      >
        <Story />
      </QueryClientProvider>
    ),
  ],
  parameters: { layout: "padded" },
} satisfies Meta<typeof TelegramSection>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Before the link, the owner reads who can read the messages.
 *
 * @summary no linked account
 */
export const NotLinked: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/Telegram can read each message/),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Link Telegram" }),
    ).toBeEnabled();
  },
};

/**
 * The link opens in Telegram, and the page shows the account once Start was
 * pressed there.
 *
 * @summary from the one-time link to the linked account
 */
export const LinksAnAccount: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Link Telegram" }),
    );

    const open = await canvas.findByRole("button", { name: "Open Telegram" });
    await expect(open).toHaveAttribute("href", LINK_URL);
    await expect(canvas.getByText(/do not share it/)).toBeVisible();

    api.channel = LINKED;
    await expect(
      await canvas.findByText("Linked to @ann", undefined, { timeout: 5000 }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Open Telegram" }),
    ).toBeNull();
  },
};

/**
 * The owner links here, then sends `/unlink` in Telegram. The used link is not
 * offered again.
 *
 * @summary an unlink in Telegram asks for a new link
 */
export const UnlinkedInTelegram: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Link Telegram" }),
    );
    api.channel = LINKED;
    await canvas.findByText("Linked to @ann", undefined, { timeout: 5000 });

    api.channel = NOT_LINKED;
    // The owner comes back to this tab.
    window.dispatchEvent(new Event("visibilitychange"));
    await expect(
      await canvas.findByRole("button", { name: "Link Telegram" }),
    ).toBeEnabled();
    await expect(
      canvas.queryByRole("button", { name: "Open Telegram" }),
    ).toBeNull();
  },
};

/**
 * A link that nobody opened ends on the page too.
 *
 * @summary an expired link asks for a new one
 */
export const Expired: Story = {
  beforeEach: () => {
    api.expiresAt = new Date(Date.now() + 300).toISOString();
  },
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Link Telegram" }),
    );
    await expect(await canvas.findByText("The link is too old")).toBeVisible();

    api.expiresAt = new Date(Date.now() + 600_000).toISOString();
    await userEvent.click(
      canvas.getByRole("button", { name: "Get a new link" }),
    );
    await expect(
      await canvas.findByRole("button", { name: "Open Telegram" }),
    ).toBeVisible();
  },
};

/**
 * The linked account with its removal.
 *
 * @summary removes the linked account
 */
export const Linked: Story = {
  beforeEach: () => {
    api.channel = LINKED;
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("Linked to @ann")).toBeVisible();
    await expect(canvas.getByText(/@stead_bot/)).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Remove link" }));
    await expect(
      await canvas.findByRole("button", { name: "Link Telegram" }),
    ).toBeVisible();
    await expect(api.requests).toHaveBeenCalledWith(REMOVE);
  },
};

/**
 * The link stays removable when the bot is gone or not reached.
 *
 * @summary a linked account without a bot
 */
export const LinkedWithoutBot: Story = {
  beforeEach: () => {
    api.channel = { ...LINKED, available: false, botUsername: null };
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("Linked to @ann")).toBeVisible();
    await expect(
      canvas.getByText(/This Stead has no Telegram bot/),
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Remove link" }));
    await waitFor(() => expect(api.requests).toHaveBeenCalledWith(REMOVE));
  },
};

/**
 * An installation whose operator set up no bot says so.
 *
 * @summary no bot is configured
 */
export const NoBot: Story = {
  beforeEach: () => {
    api.channel = { available: false, botUsername: null, link: null };
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/This Stead has no Telegram bot/),
    ).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

/**
 * A configured bot that Telegram did not confirm yet offers no link.
 *
 * @summary the bot is not ready
 */
export const NotReady: Story = {
  beforeEach: () => {
    api.channel = { available: true, botUsername: null, link: null };
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/has not reached Telegram yet/),
    ).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

/**
 * A failed read is announced and can be repeated.
 *
 * @summary the settings did not load
 */
export const LoadFails: Story = {
  beforeEach: () => {
    api.failing.add(READ);
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Could not load your Telegram settings.",
    );

    api.failing.clear();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(
      await canvas.findByRole("button", { name: "Link Telegram" }),
    ).toBeVisible();
  },
};

/**
 * A failed link and a failed removal leave the state as it was.
 *
 * @summary a failed change is announced
 */
export const ChangeFails: Story = {
  beforeEach: () => {
    api.failing.add(CREATE).add(REMOVE);
  },
  play: async ({ canvas, canvasElement }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Link Telegram" }),
    );
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Could not get a link.",
    );

    // The link is made elsewhere, and its removal then fails here.
    api.channel = LINKED;
    api.failing.delete(CREATE);
    await userEvent.click(
      canvas.getByRole("button", { name: "Link Telegram" }),
    );
    await userEvent.click(
      await canvas.findByRole(
        "button",
        { name: "Remove link" },
        { timeout: 5000 },
      ),
    );
    await waitFor(() =>
      expect(within(canvasElement).getByRole("alert")).toHaveTextContent(
        "Could not remove the link.",
      ),
    );
    await expect(canvas.getByText("Linked to @ann")).toBeVisible();
  },
};
