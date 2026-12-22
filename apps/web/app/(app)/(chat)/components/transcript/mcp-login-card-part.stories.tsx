import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
import { vi } from "vitest";

// Import the hooks via the REAL specifier: sb.mock (preview.tsx) redirects it
// to the __mocks__ module. The stable spies come from that manual mock and are
// injected into the redirected hooks in `beforeEach`.
import * as actions from "@/lib/services/mcp-oauth/owner-actions";
import {
  confirmMutate,
  connectMutate,
} from "@/lib/services/mcp-oauth/__mocks__/owner-actions";
import type { OwnerMcpConnectResponse } from "@/lib/api/generated/models/ownerMcpConnectResponse";
import { McpLoginCardPart } from "./mcp-login-card-part";

const useConnectMcpServer = vi.mocked(actions.useConnectMcpServer, {
  partial: true,
});

const useConfirmMcpBinding = vi.mocked(actions.useConfirmMcpBinding, {
  partial: true,
});

const openLogin = vi.mocked(actions.openLogin);

const SAME_OFFER: OwnerMcpConnectResponse = {
  warning: null,
  authorizationUrl: "https://auth.example.com/authorize?state=o.same",
  serverName: "docs",
  resourceOrigin: "https://mcp.example.com",
  issuerHost: "auth.example.com",
};

const CHANGED_OFFER: OwnerMcpConnectResponse & { warning: string } = {
  ...SAME_OFFER,
  authorizationUrl: "https://login.other.net/authorize?state=o.changed",
  issuerHost: "login.other.net",
  warning: "Login is handled by login.other.net, not mcp.example.com",
};

const meta = {
  component: McpLoginCardPart,
  tags: ["autodocs"],
  args: {
    chatId: "chat-1",
    card: {
      serverName: "docs",
      resourceOrigin: "https://mcp.example.com",
      issuerHost: "auth.example.com",
      action: "connect",
    },
  },
  beforeEach: () => {
    connectMutate.mockClear();
    confirmMutate.mockClear();
    openLogin.mockClear();
    useConnectMcpServer.mockReturnValue({
      mutate: connectMutate,
      isPending: false,
    });
    useConfirmMcpBinding.mockReturnValue({
      mutate: confirmMutate,
      isPending: false,
      isSuccess: false,
    });
  },
  parameters: { layout: "padded" },
} satisfies Meta<typeof McpLoginCardPart>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * A Workspace OAuth server with no grant: the card names the server, the
 * origin that receives the token, and the login host, and offers Connect.
 *
 * @summary Connect card of a Workspace MCP server with no grant
 */
export const Connect: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("docs needs a login")).toBeVisible();
    await expect(
      canvas.getByText(/Tokens go to https:\/\/mcp\.example\.com/),
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Connect" }));

    // SAFETY: the card calls `mutate` with the request and its callbacks,
    // asserted by shape right below.
    const [variables, callbacks] = connectMutate.mock.calls[0] as [
      { chatId: string; server: string },
      { onSuccess: (offer: OwnerMcpConnectResponse) => void },
    ];

    await expect(variables).toEqual({ chatId: "chat-1", server: "docs" });
    await expect(confirmMutate).not.toHaveBeenCalled();

    // An offer that discloses what the card showed opens the login at once.
    callbacks.onSuccess(SAME_OFFER);
    await expect(openLogin).toHaveBeenCalledWith(SAME_OFFER.authorizationUrl);
  },
};

/**
 * The entry or its login host changed after the card was shown: Connect shows
 * the fresh offer, with its warning, and opens the login only when the owner
 * continues.
 *
 * @summary Connect shows a changed offer before the login opens
 */
export const ChangedOffer: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("button", { name: "Connect" }));

    // SAFETY: as in Connect.
    const [, callbacks] = connectMutate.mock.calls[0] as [
      unknown,
      { onSuccess: (offer: OwnerMcpConnectResponse) => void },
    ];

    callbacks.onSuccess(CHANGED_OFFER);

    await expect(await canvas.findByText(/The login changed/)).toBeVisible();
    await expect(canvas.getByText(CHANGED_OFFER.warning)).toBeVisible();
    await expect(openLogin).not.toHaveBeenCalled();

    await userEvent.click(
      canvas.getByRole("button", { name: "Continue to login" }),
    );
    await expect(openLogin).toHaveBeenCalledWith(
      CHANGED_OFFER.authorizationUrl,
    );
  },
};

/**
 * The owner already holds a grant for this server, from another Workspace:
 * the card asks for approval in this one and sends the digest it showed.
 *
 * @summary Confirm card of a granted server with no binding here
 */
export const Confirm: Story = {
  tags: ["ai-generated"],
  args: {
    card: {
      serverName: "docs",
      resourceOrigin: "https://mcp.example.com",
      issuerHost: "auth.example.com",
      action: "confirm",
      confirm: {
        root: "machine://devl/srv/work",
        resource: "https://mcp.example.com/mcp",
        issuer: "https://auth.example.com",
        digest: "d".repeat(64),
        digestKeyId: "key-1",
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText("Use your login for docs in this Workspace?"),
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Confirm" }));
    await expect(confirmMutate).toHaveBeenCalledWith({
      chatId: "chat-1",
      server: "docs",
      root: "machine://devl/srv/work",
      resource: "https://mcp.example.com/mcp",
      issuer: "https://auth.example.com",
      digest: "d".repeat(64),
      digestKeyId: "key-1",
    });
  },
};

/**
 * After a confirmation the card says so and takes no second click.
 *
 * @summary Confirm card after the owner confirmed
 */
export const Confirmed: Story = {
  tags: ["ai-generated"],
  args: Confirm.args,
  beforeEach: () => {
    useConfirmMcpBinding.mockReturnValue({
      mutate: confirmMutate,
      isPending: false,
      isSuccess: true,
    });
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "Confirmed" }),
    ).toBeDisabled();
  },
};

/**
 * A login handled on another registrable domain than the server: the card
 * shows the warning before the owner acts.
 *
 * @summary card with the registrable-domain warning
 */
export const AnotherDomain: Story = {
  tags: ["ai-generated"],
  args: {
    card: {
      serverName: "docs",
      resourceOrigin: "https://mcp.example.com",
      issuerHost: "login.other.net",
      warning: "Login is handled by login.other.net, not mcp.example.com",
      action: "connect",
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(
        "Login is handled by login.other.net, not mcp.example.com",
      ),
    ).toBeVisible();
  },
};

/**
 * An owner-declared server in `auth`: the notice names the server and offers
 * Connect in Settings. It shows no origin, login host, or URL.
 *
 * @summary Login notice of a declared MCP server
 */
export const DeclaredServer: Story = {
  tags: ["ai-generated"],
  args: { card: { serverName: "notes", action: "settings" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText("notes needs a login")).toBeVisible();
    await expect(
      canvas.getByRole("link", { name: "Connect in Settings" }),
    ).toHaveAttribute("href", "/settings/mcp-servers");
    await expect(canvas.queryByText(/Tokens go to/)).toBeNull();
  },
};
