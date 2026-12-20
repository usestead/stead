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
import { McpLoginCardPart } from "./mcp-login-card-part";

const useConnectMcpServer = vi.mocked(actions.useConnectMcpServer, {
  partial: true,
});

const useConfirmMcpBinding = vi.mocked(actions.useConfirmMcpBinding, {
  partial: true,
});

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
    useConnectMcpServer.mockReturnValue({
      mutate: connectMutate,
      isPending: false,
    });
    useConfirmMcpBinding.mockReturnValue({
      mutate: confirmMutate,
      isPending: false,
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
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("docs needs a login")).toBeVisible();
    await expect(
      canvas.getByText(/Tokens go to https:\/\/mcp\.example\.com/),
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Connect" }));
    await expect(connectMutate).toHaveBeenCalledWith({
      chatId: "chat-1",
      server: "docs",
    });
    await expect(confirmMutate).not.toHaveBeenCalled();
  },
};

/**
 * The owner already holds a grant for this server, from another Workspace:
 * the card asks for approval in this one and sends the digest it showed.
 *
 * @summary Confirm card of a granted server with no binding here
 */
export const Confirm: Story = {
  args: {
    card: {
      serverName: "docs",
      resourceOrigin: "https://mcp.example.com",
      issuerHost: "auth.example.com",
      action: "confirm",
      confirm: {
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
      resource: "https://mcp.example.com/mcp",
      issuer: "https://auth.example.com",
      digest: "d".repeat(64),
      digestKeyId: "key-1",
    });
  },
};

/**
 * A login handled on another registrable domain than the server: the card
 * shows the warning before the owner acts.
 *
 * @summary card with the registrable-domain warning
 */
export const AnotherDomain: Story = {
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
