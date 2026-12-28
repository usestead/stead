import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { vi } from "vitest";

// Import through the real specifiers: sb.mock redirects them to the mocks
// registered in preview.tsx, so the component and these stories agree. The
// spies come from that manual mock and are injected in `beforeEach`.
import * as ownerActions from "@/lib/services/mcp-oauth/owner-actions";
import * as ownerSettings from "@/lib/services/mcp-oauth/owner-settings";
import {
  connectRowMutate,
  refetchOwnerMcpSettings,
  removeMutate,
  saveMutate,
} from "@/lib/services/mcp-oauth/__mocks__/owner-settings";
import type {
  OwnerMcpConnectResponse,
  OwnerMcpServerResponse,
  OwnerMcpSettings,
} from "@/lib/services/mcp-oauth/owner-settings";

import { McpServersSection } from "./mcp-servers-section";

const useOwnerMcpSettings = vi.mocked(ownerSettings.useOwnerMcpSettings, {
  partial: true,
});

const useSaveOwnerMcpServer = vi.mocked(ownerSettings.useSaveOwnerMcpServer, {
  partial: true,
});

const useRemoveOwnerMcpRow = vi.mocked(ownerSettings.useRemoveOwnerMcpRow, {
  partial: true,
});

const useConnectOwnerMcpRow = vi.mocked(ownerSettings.useConnectOwnerMcpRow, {
  partial: true,
});

const saveProblem = vi.mocked(ownerSettings.saveProblem);

const openLogin = vi.mocked(ownerActions.openLogin);

/** A dialog fades in, so its content is not visible at once. */
const expectVisible = (element: HTMLElement) =>
  waitFor(() => expect(element).toBeVisible());

const notes: OwnerMcpServerResponse = {
  id: "server-notes",
  name: "notes",
  url: "https://mcp.notes.example/mcp",
  mode: "oauth",
  header: null,
  state: "needs login",
};

const tickets: OwnerMcpServerResponse = {
  id: "server-tickets",
  name: "tickets",
  url: "https://tickets.example/mcp",
  mode: "header",
  header: { name: "Authorization", valueSet: true },
  state: null,
};

const weather: OwnerMcpServerResponse = {
  id: "server-weather",
  name: "weather",
  url: "https://weather.example/mcp",
  mode: "none",
  header: null,
  state: null,
};

const drafts: OwnerMcpServerResponse = {
  ...notes,
  id: "server-drafts",
  name: "drafts",
  state: "not stored",
};

const LISTS: OwnerMcpSettings = {
  servers: [notes, drafts, tickets, weather],
  grants: [
    {
      id: "grant-1",
      resource: "https://mcp.example.com/mcp",
      issuer: "https://login.example.com",
      state: "active",
      expiresAt: null,
    },
  ],
  bindings: [
    {
      id: "binding-1",
      serverName: "docs",
      machine: "devl",
      rootPath: "/srv/projects/app",
      resource: "https://mcp.example.com/mcp",
      issuer: "https://login.example.com",
      state: "active",
    },
  ],
};

const OFFER: OwnerMcpConnectResponse = {
  warning: "Login is handled by login.other.net, not mcp.notes.example",
  authorizationUrl: "https://login.other.net/authorize?state=abc",
  serverName: "notes",
  resourceOrigin: "https://mcp.notes.example",
  issuerHost: "login.other.net",
  scope: { requested: "read write", added: "write" },
};

function show(data: OwnerMcpSettings) {
  useOwnerMcpSettings.mockReturnValue({
    data,
    isPending: false,
    isError: false,
    refetch: refetchOwnerMcpSettings,
  });
}

const meta = {
  component: McpServersSection,
  beforeEach: () => {
    for (const spy of [saveMutate, removeMutate, connectRowMutate]) {
      spy.mockReset();
    }

    refetchOwnerMcpSettings.mockClear();
    openLogin.mockClear();
    useSaveOwnerMcpServer.mockReturnValue({
      mutate: saveMutate,
      isPending: false,
      error: null,
    });
    useRemoveOwnerMcpRow.mockReturnValue({
      mutate: removeMutate,
      isPending: false,
    });
    useConnectOwnerMcpRow.mockReturnValue({
      mutate: connectRowMutate,
      isPending: false,
    });
    show(LISTS);
  },
} satisfies Meta<typeof McpServersSection>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Declarations, logins, and Workspace access. Only a server with a login
 * offers Connect, and a header value never shows.
 *
 * @summary The three lists with one row of each kind
 */
export const Lists: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const servers = within(canvas.getByRole("list", { name: "Your servers" }));

    await expect(servers.getByText("Needs login")).toBeVisible();
    await expect(servers.getByText("Not stored")).toBeVisible();
    await expect(
      servers.getByRole("button", { name: "Connect notes" }),
    ).toBeEnabled();
    await expect(
      servers.queryByRole("button", { name: "Connect tickets" }),
    ).toBeNull();
    await expect(
      servers.getByText("Sends Authorization. A value is set."),
    ).toBeVisible();
    await expect(
      within(canvas.getByRole("list", { name: "Logins" })).getByText(
        "Login at https://login.example.com",
      ),
    ).toBeVisible();
    await expect(
      within(canvas.getByRole("list", { name: "Workspace access" })).getByText(
        "/srv/projects/app on devl",
      ),
    ).toBeVisible();
  },
};

/** Opening Add and editing its Name must not render the settings query again.
 * @summary keep incomplete server edits inside the dialog
 */
export const AddIsolation: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(useOwnerMcpSettings).toHaveBeenCalled();
    useOwnerMcpSettings.mockClear();
    await userEvent.click(canvas.getByRole("button", { name: "Add a server" }));
    const dialog = within(await screen.findByRole("dialog"));
    const name = dialog.getByLabelText("Name");
    await expectVisible(name);
    await userEvent.type(name, "docs{Enter}");
    await expect(name).toHaveValue("docs");
    await expect(dialog.getByRole("button", { name: "Add" })).toBeDisabled();
    await expect(saveMutate).not.toHaveBeenCalled();
    await expect(useOwnerMcpSettings).not.toHaveBeenCalled();
  },
};

/** Nothing declared, no login, no Workspace: each list says so. */
export const Empty: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    show({ servers: [], grants: [], bindings: [] });
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText("You have added no servers.")).toBeVisible();
    await expect(
      canvas.getByText("Stead holds no logins for you."),
    ).toBeVisible();
    await expect(
      canvas.getByText("No Workspace uses your logins."),
    ).toBeVisible();
  },
};

/** The first load failed; the owner can try again. */
export const Unavailable: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    useOwnerMcpSettings.mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true,
      refetch: refetchOwnerMcpSettings,
    });
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(refetchOwnerMcpSettings).toHaveBeenCalledOnce();
  },
};

/** The lists are loading. */
export const Loading: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    useOwnerMcpSettings.mockReturnValue({
      data: undefined,
      isPending: true,
      isError: false,
      refetch: refetchOwnerMcpSettings,
    });
  },
};

/**
 * The purge removed the header value: the row says so, and the form asks for
 * it before it can save.
 *
 * @summary A header server whose stored value is gone
 */
export const HeaderValueGone: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    show({
      ...LISTS,
      servers: [
        { ...tickets, header: { name: "Authorization", valueSet: false } },
      ],
    });
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByText(/The value of Authorization is gone/),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Edit tickets" }));

    const dialog = within(await screen.findByRole("dialog"));

    await expect(dialog.getByRole("button", { name: /Save/ })).toBeDisabled();
    await userEvent.type(dialog.getByLabelText("Header value"), "new-value");
    await expect(dialog.getByRole("button", { name: /Save/ })).toBeEnabled();
  },
};

/** Connect shows what the login discloses, and only then opens it. */
export const ConnectDisclosesTheLogin: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    connectRowMutate.mockImplementation((_row, { onSuccess }) =>
      onSuccess(OFFER),
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(
      canvas.getByRole("button", { name: "Connect notes" }),
    );
    await expect(connectRowMutate.mock.calls[0]?.[0]).toEqual({
      kind: "server",
      id: "server-notes",
    });

    const dialog = within(await screen.findByRole("dialog"));

    await expectVisible(
      dialog.getByText(
        "Login is handled by login.other.net, not mcp.notes.example",
      ),
    );
    await expectVisible(
      dialog.getByText("Tokens go to https://mcp.notes.example."),
    );
    await expectVisible(dialog.getByText("read write"));
    await expectVisible(dialog.getByText("write"));
    await expect(openLogin).not.toHaveBeenCalled();
    await userEvent.click(
      dialog.getByRole("button", { name: "Continue to login" }),
    );
    await expect(openLogin).toHaveBeenCalledWith(OFFER.authorizationUrl);
  },
};

/** A login that starts after the owner opened a form leaves the form and its text alone. */
export const ConnectLeavesAnOpenForm: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(
      canvas.getByRole("button", { name: "Connect notes" }),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Edit weather" }));

    const form = await screen.findByRole("dialog", { name: "Edit weather" });
    const name = within(form).getByLabelText("Name");

    await userEvent.type(name, "-2");
    connectRowMutate.mock.calls[0]?.[1].onSuccess(OFFER);
    await userEvent.type(name, "b");
    await expect(name).toHaveValue("weather-2b");
    await expectVisible(form);
    await expect(
      screen.queryByRole("dialog", { name: "Log in to notes" }),
    ).toBeNull();
  },
};

/** A new header server sends its value once; the login mode sends no header. */
export const AddHeaderServer: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("button", { name: "Add a server" }));

    const dialog = within(await screen.findByRole("dialog"));

    await userEvent.type(dialog.getByLabelText("Name"), "crm");
    await userEvent.type(
      dialog.getByLabelText("Address"),
      "https://crm.example/mcp",
    );
    await userEvent.click(dialog.getByRole("combobox"));
    await userEvent.click(
      await screen.findByRole("option", { name: "Header value" }),
    );

    const value = await dialog.findByLabelText("Header value");

    await expect(value).toHaveAttribute("type", "password");
    await userEvent.type(value, "Bearer example");
    await userEvent.click(dialog.getByRole("button", { name: /Add/ }));
    await expect(saveMutate.mock.calls[0]?.[0]).toEqual({
      id: undefined,
      body: {
        name: "crm",
        url: "https://crm.example/mcp",
        mode: "header",
        header: { name: "Authorization", value: "Bearer example" },
      },
    });
  },
};

/** An edit that leaves the value empty keeps the stored one: the request has no value. */
export const EditKeepsTheHeaderValue: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("button", { name: "Edit tickets" }));

    const dialog = within(await screen.findByRole("dialog"));

    await expect(dialog.getByLabelText("Header value")).toHaveValue("");
    await expectVisible(dialog.getByText(/A value is set/));

    const name = dialog.getByLabelText("Name");

    await userEvent.clear(name);
    await userEvent.type(name, "issues{Enter}");
    await expect(saveMutate.mock.calls[0]?.[0]).toEqual({
      id: "server-tickets",
      body: {
        name: "issues",
        url: tickets.url,
        mode: "header",
        header: { name: "Authorization" },
      },
    });
  },
};

/** The API refused the save; the form stays open and says what to change. */
export const SaveRefused: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    useSaveOwnerMcpServer.mockReturnValue({
      mutate: saveMutate,
      isPending: false,
      error: new Error("refused"),
    });
    saveProblem.mockReturnValue("You already have a server with this name.");
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Edit weather" }),
    );
    await expectVisible(
      await screen.findByText("You already have a server with this name."),
    );
  },
};

/** Each removal asks first and names what else changes. */
export const DisconnectAsksFirst: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    removeMutate.mockImplementation((_row, { onSuccess }) =>
      onSuccess({ revocationUnconfirmed: true }),
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(
      canvas.getByRole("button", {
        name: "Disconnect https://mcp.example.com/mcp",
      }),
    );

    const dialog = within(await screen.findByRole("alertdialog"));

    await expectVisible(dialog.getByText(/you confirm each Workspace again/));
    await expect(removeMutate).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole("button", { name: "Disconnect" }));
    await expect(removeMutate.mock.calls[0]?.[0]).toEqual({
      kind: "grant",
      id: "grant-1",
    });
  },
};
