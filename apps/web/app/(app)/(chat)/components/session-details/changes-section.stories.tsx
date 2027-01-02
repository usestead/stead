import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, mocked, userEvent, waitFor, within } from "storybook/test";

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarProvider,
} from "@workspace/ui/components/sidebar";

import type { ChatLinkResponse } from "@/lib/api/generated/models";

import { ChangesSectionView } from "./changes-section";

const PR_URL = "https://github.com/usestead/stead/pull/1339";

const STATUS = {
  title: "feat(machines): experimental remote Machines",
  state: "OPEN",
  isDraft: false,
  additions: 23_332,
  deletions: 478,
  ci: { state: "SUCCESS", total: 42, passed: 42 },
} satisfies ChatLinkResponse["status"];

const link = (overrides: Partial<ChatLinkResponse> = {}): ChatLinkResponse => ({
  id: "link-1",
  url: PR_URL,
  number: 1339,
  origin: "tool",
  createdAt: "2026-12-19T10:00:00.000Z",
  status: STATUS,
  ...overrides,
});

/** One link per state the row tells apart. */
const MIXED_LINKS = [
  link(),
  link({
    id: "link-2",
    url: "https://github.com/usestead/stead/pull/2369",
    number: 2369,
    status: {
      title: "docs(openspec): propose Chat links",
      state: "OPEN",
      isDraft: true,
      additions: 1376,
      deletions: 11,
      ci: { state: "PENDING", total: 46, passed: 37 },
    },
  }),
  link({
    id: "link-3",
    url: "https://github.com/usestead/stead/pull/2350",
    number: 2350,
    status: {
      title: "fix(web): reread Chat links that a change outdated mid-read",
      state: "MERGED",
      isDraft: false,
      additions: 112,
      deletions: 40,
      ci: { state: "SUCCESS", total: 50, passed: 50 },
    },
  }),
  link({
    id: "link-4",
    url: "https://github.com/usestead/stead/pull/2340",
    number: 2340,
    status: {
      title: "feat(api): read pull request status",
      state: "OPEN",
      isDraft: false,
      additions: 2204,
      deletions: 310,
      ci: { state: "FAILURE", total: 46, passed: 37 },
    },
  }),
  link({
    id: "link-5",
    url: "https://github.com/usestead/stead/pull/2301",
    number: 2301,
    status: {
      title: "chore: try a second add field",
      state: "CLOSED",
      isDraft: false,
      additions: 8,
      deletions: 8,
      ci: null,
    },
  }),
  link({
    id: "link-6",
    url: "https://github.com/usestead/stead/pull/7",
    number: 7,
    status: null,
  }),
];

/** What the API answers for an add it refuses, such as one to a full Chat. */
const REFUSAL = "This Chat already holds 50 links.";

const meta = {
  title: "Chat/Session details/Changes section",
  component: ChangesSectionView,
  args: {
    links: [],
    onAdd: fn(),
    onRemove: fn(),
  },
  parameters: { layout: "fullscreen" },
  // The section sits in the details sidebar, as in the app: a 256px rail and
  // the group's padding. The padding also keeps the first row out from under
  // the test browser's pointer, which rests at the page's top-left corner.
  decorators: [
    (Story) => (
      <SidebarProvider keyboardShortcut={null}>
        <Sidebar collapsible="none">
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupContent>
                <Story />
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
        </Sidebar>
      </SidebarProvider>
    ),
  ],
} satisfies Meta<typeof ChangesSectionView>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The track that gives a row's trailing control its width only while shown. */
function revealTrack(control: HTMLElement) {
  const track = control.closest<HTMLElement>("[data-slot=hover-reveal]");

  if (track === null) throw new Error("The control is not in a HoverReveal.");

  return track;
}

/** Opens the add field from its row and returns the field. */
async function openField(canvas: ReturnType<typeof within>) {
  await userEvent.click(
    canvas.getByRole("button", { name: "Link pull or merge request" }),
  );

  const input = canvas.getByRole("textbox", {
    name: "Pull or merge request URL",
  });

  await expect(input).toHaveFocus();

  return input;
}

/**
 * Use for a link whose pull request status `read` admitted: the state icon, the title as plain text, and under it the number, the line counts, and the CI rollup. The link is named by the state and the title; the line below describes it.
 *
 * @summary A linked pull request with its status
 */
export const Basic: Story = {
  tags: ["ai-generated"],
  args: {
    links: [
      link({
        status: { ...STATUS, title: "<b>fix</b>: a title is text, not markup" },
      }),
    ],
  },
  play: async ({ canvas }) => {
    const row = canvas.getByRole("link", {
      name: "Open pull request #1339: <b>fix</b>: a title is text, not markup, opens in a new tab",
    });

    await expect(row).toHaveAttribute("href", PR_URL);
    await expect(row).toHaveAttribute("target", "_blank");
    await expect(row).toHaveAttribute("rel", "noopener noreferrer");
    await expect(row).toHaveAccessibleDescription(
      "#1339 +23,332 −478 CI passed 42 of 42",
    );
    await expect(
      canvas.getByText("<b>fix</b>: a title is text, not markup"),
    ).toBeVisible();
    await expect(canvas.getByText("+23,332 −478")).toBeVisible();
    await expect(canvas.getByTitle("CI passed 42 of 42")).toBeVisible();
    // A passed rollup is its mark alone.
    await expect(canvas.queryByText("42/42")).toBeNull();
  },
};

/**
 * Use for a Chat with no links: the row that links a pull request is the whole section, with no separate empty row.
 *
 * @summary No links: only the row that links one
 */
export const NoLinks: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("link")).toBeNull();
    await expect(canvas.getAllByRole("listitem")).toHaveLength(1);
    await expect(
      canvas.getByRole("list", { name: "Linked changes" }),
    ).toContainElement(
      canvas.getByRole("button", { name: "Link pull or merge request" }),
    );
  },
};

/**
 * Use for the states a row tells apart by its monochrome icon and its name: open, draft, merged, and closed (its title muted); CI passed (the mark alone), running, and failing (only the failure mark is red, beside passed of total); and a link without status, which shows its short reference and its URL.
 *
 * @summary Every pull request and CI state, and a link without status
 */
export const PullRequestStates: Story = {
  tags: ["ai-generated"],
  args: { links: MIXED_LINKS },
  play: async ({ canvas }) => {
    for (const name of [
      /^Open pull request #1339: /u,
      /^Draft pull request #2369: /u,
      /^Merged pull request #2350: /u,
      /^Open pull request #2340: /u,
      /^Closed pull request #2301: /u,
      /^Pull request usestead\/stead#7, opens in a new tab$/u,
    ]) {
      await expect(canvas.getByRole("link", { name })).toBeVisible();
    }

    await expect(canvas.getByTitle("CI passed 42 of 42")).toBeVisible();
    await expect(
      canvas.getByTitle("CI running, 37 of 46 passed"),
    ).toHaveTextContent(/^37\/46/u);
    await expect(
      canvas.getByTitle("CI failing, 37 of 46 passed"),
    ).toBeVisible();
    await expect(
      canvas.getByText("github.com/usestead/stead/pull/7"),
    ).toBeVisible();
  },
};

/**
 * Use for a Chat that links both forges: a GitLab merge request reads `!8` where a pull request reads `#8`, in the row, its name, and its Unlink control. A link without status shows its full group path and its URL.
 *
 * @summary Merge requests beside a pull request with the same number
 */
export const MergeRequests: Story = {
  args: {
    links: [
      link({ url: "https://github.com/usestead/stead/pull/8", number: 8 }),
      link({
        id: "link-2",
        url: "https://gitlab.com/group/project/-/merge_requests/8",
        number: 8,
        status: { ...STATUS, title: "Add the exporter", state: "MERGED" },
      }),
      link({
        id: "link-3",
        url: "https://gitlab.com/group/sub/project/-/merge_requests/9",
        number: 9,
        status: null,
      }),
    ],
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("link", { name: /^Open pull request #8: /u }),
    ).toHaveAccessibleDescription(/^#8 /u);
    await expect(
      canvas.getByRole("link", {
        name: "Merged merge request !8: Add the exporter, opens in a new tab",
      }),
    ).toHaveAccessibleDescription(/^!8 /u);
    await expect(
      canvas.getByRole("link", {
        name: "Merge request group/sub/project!9, opens in a new tab",
      }),
    ).toHaveAttribute(
      "href",
      "https://gitlab.com/group/sub/project/-/merge_requests/9",
    );

    for (const name of ["Unlink #8", "Unlink !8", "Unlink !9"]) {
      await expect(canvas.getByRole("button", { name })).toBeInTheDocument();
    }
  },
};

/**
 * Use for the rows that hold the most: a running pull request with five-digit line counts, whose counts yield with an ellipsis and keep the exact numbers in their title, and a link without status in a long repository, whose name fades while its number stays whole.
 *
 * @summary What yields on a crowded row
 */
export const CrowdedRows: Story = {
  tags: ["ai-generated"],
  args: {
    links: [
      link({
        url: "https://github.com/usestead/stead/pull/12880",
        number: 12_880,
        status: {
          title: "refactor(api): split the run executor into attempt stages",
          state: "OPEN",
          isDraft: false,
          additions: 48_215,
          deletions: 31_904,
          ci: { state: "PENDING", total: 240, passed: 118 },
        },
      }),
      link({
        id: "link-2",
        url: "https://github.com/microsoft/vscode-remote-release/pull/10432",
        number: 10_432,
        status: null,
      }),
    ],
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByTitle("+48,215 −31,904")).toBeVisible();
    await expect(
      canvas.getByTitle("CI running, 118 of 240 passed"),
    ).toBeVisible();

    const unread = canvas.getByRole("link", {
      name: "Pull request microsoft/vscode-remote-release#10432, opens in a new tab",
    });

    const number = within(unread).getByText("#10432");

    await expect(number.getBoundingClientRect().right).toBeLessThanOrEqual(
      unread.getBoundingClientRect().right,
    );
  },
};

/**
 * Use for a title longer than the row: it fades at the trailing edge instead of ending in an ellipsis, and carries the whole title as its tooltip.
 *
 * @summary A long title fades rather than truncates
 */
export const LongTitle: Story = {
  tags: ["ai-generated"],
  args: {
    links: [
      link({
        status: {
          ...STATUS,
          title:
            "feat(machines): experimental remote Machines with recipe instances and SSH hosts",
        },
      }),
    ],
  },
  play: async ({ canvas }) => {
    const title = canvas.getByText(/^feat\(machines\): experimental remote/u);
    // SAFETY: SidebarRowTitle renders its text inside the span that clips it.
    const clip = title.parentElement as HTMLElement;

    await waitFor(() => expect(clip).toHaveAttribute("data-clipped", "true"));
    await expect(getComputedStyle(clip).textOverflow).toBe("clip");
    await expect(clip).toHaveAttribute("title", title.textContent);
  },
};

/**
 * Use for removing a link from the keyboard: Unlink takes no width at rest, appears while the row's link holds keyboard focus, and is the next tab stop.
 *
 * @summary Unlink is reachable by keyboard
 */
export const UnlinkByKeyboard: Story = {
  tags: ["ai-generated"],
  args: { links: [link()] },
  play: async ({ args, canvas }) => {
    const unlink = canvas.getByRole("button", { name: "Unlink #1339" });
    const track = revealTrack(unlink);

    // Below `md` there is no hover to reveal it with, so it always shows.
    await expect(track.getBoundingClientRect().width === 0).toBe(
      window.matchMedia("(min-width: 48rem)").matches,
    );

    await userEvent.tab();
    await expect(canvas.getByRole("link")).toHaveFocus();
    await waitFor(() =>
      expect(track.getBoundingClientRect().width).toBeGreaterThan(0),
    );

    await userEvent.tab();
    await expect(unlink).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onRemove).toHaveBeenCalledWith("link-1");
  },
};

/**
 * Use while a remove is in flight: the row's Unlink stays out without hover, disabled, with a spinner in place of its icon.
 *
 * @summary A link being removed
 */
export const Removing: Story = {
  tags: ["ai-generated"],
  args: { links: [link()], removingId: "link-1" },
  play: async ({ canvas }) => {
    const unlink = canvas.getByRole("button", { name: "Unlink #1339" });

    await expect(unlink).toBeDisabled();
    await expect(
      revealTrack(unlink).getBoundingClientRect().width,
    ).toBeGreaterThan(0);
  },
};

/**
 * Use for a remove the API refused: its sentence shows under the list as an alert, and the link stays.
 *
 * @summary A refused remove, in the server's words
 */
export const RemoveError: Story = {
  tags: ["ai-generated"],
  args: {
    links: [link()],
    removeError: "This Chat is archived, so its links cannot change.",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "This Chat is archived, so its links cannot change.",
    );
    await expect(canvas.getByRole("link")).toBeVisible();
  },
};

/**
 * Use while the links load: two placeholders in the shape of a link row.
 *
 * @summary The links loading
 */
export const Loading: Story = {
  tags: ["ai-generated"],
  args: { loading: true },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("status", { name: "Loading linked changes" }),
    ).toBeVisible();
  },
};

/**
 * Use for typing a URL that names a pull request, here without a scheme and with a fragment: the line under the field shows the pull request it links, and the Enter key appears at the field's end.
 *
 * @summary A valid URL previews what it links
 */
export const AddValidValue: Story = {
  tags: ["ai-generated"],
  play: async ({ args, canvas }) => {
    const input = await openField(canvas);

    await userEvent.type(input, "github.com/usestead/stead/pull/2369#top");
    await expect(input).toHaveAccessibleDescription("usestead/stead#2369");
    await expect(input).toHaveAttribute("aria-invalid", "false");
    await expect(canvas.getByText("↵")).toBeVisible();
    await expect(args.onAdd).not.toHaveBeenCalled();
  },
};

/**
 * Use for linking with Enter: the URL goes out normalized to `https://`, and once it is linked the field closes and focus returns to its row.
 *
 * @summary Enter links the normalized URL
 */
export const AddWithEnter: Story = {
  tags: ["ai-generated"],
  args: {
    onAdd: fn((_url: string, onAdded: () => void) => onAdded()),
  },
  play: async ({ args, canvas }) => {
    const input = await openField(canvas);

    await userEvent.type(input, "github.com/usestead/stead/pull/2369{Enter}");
    await expect(args.onAdd).toHaveBeenCalledOnce();
    await expect(args.onAdd).toHaveBeenCalledWith(
      "https://github.com/usestead/stead/pull/2369",
      expect.any(Function),
    );
    await expect(canvas.queryByRole("textbox")).toBeNull();
    await expect(
      canvas.getByRole("button", { name: "Link pull or merge request" }),
    ).toHaveFocus();
  },
};

/**
 * Use for an add that settles after the owner moved elsewhere: the field closes, and focus stays where the owner put it.
 *
 * @summary A late link leaves focus alone
 */
export const AddSettledElsewhere: Story = {
  tags: ["ai-generated"],
  play: async ({ args, canvas, canvasElement }) => {
    const input = await openField(canvas);

    await userEvent.type(input, `${PR_URL}{Enter}`);
    // Leaving a field that holds a URL keeps it open.
    await userEvent.click(canvasElement.ownerDocument.body);
    await expect(input).toBeVisible();

    const [[, onAdded]] = mocked(args.onAdd).mock.calls;

    onAdded();
    await waitFor(() => expect(canvas.queryByRole("textbox")).toBeNull());
    await expect(
      canvas.getByRole("button", { name: "Link pull or merge request" }),
    ).not.toHaveFocus();
  },
};

/**
 * Use for a value that names no pull request: the line under the field shows the expected form while the owner types, and only Enter marks the field invalid. Nothing is linked.
 *
 * @summary An invalid URL is refused on Enter, not while typing
 */
export const AddInvalidValue: Story = {
  tags: ["ai-generated"],
  play: async ({ args, canvas }) => {
    const input = await openField(canvas);

    await userEvent.type(input, "github.com/usestead/stead/issues/7");
    await expect(input).toHaveAccessibleDescription(
      "Use github.com/owner/repo/pull/N or gitlab.com/group/project/-/merge_requests/N",
    );
    await expect(input).toHaveAttribute("aria-invalid", "false");
    await expect(canvas.queryByRole("alert")).toBeNull();

    await userEvent.keyboard("{Enter}");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "Use github.com/owner/repo/pull/N or gitlab.com/group/project/-/merge_requests/N",
    );
    await expect(args.onAdd).not.toHaveBeenCalled();

    // An edit takes the mark back off, and the next Enter puts it back.
    await userEvent.type(input, "{Backspace}");
    await expect(input).toHaveAttribute("aria-invalid", "false");
    await userEvent.type(input, "7{Enter}");
    await expect(input).toHaveAttribute("aria-invalid", "true");
  },
};

/**
 * Use for the common case: a copied pull request URL pasted into the empty field links at once, normalized, with no Enter.
 *
 * @summary Pasting a pull request URL links it
 */
export const AddByPaste: Story = {
  tags: ["ai-generated"],
  play: async ({ args, canvas }) => {
    const input = await openField(canvas);

    await userEvent.paste(
      "http://github.com/usestead/stead/pull/2369?notification_referrer_id=1",
    );

    await expect(args.onAdd).toHaveBeenCalledOnce();
    await expect(args.onAdd).toHaveBeenCalledWith(
      "https://github.com/usestead/stead/pull/2369",
      expect.any(Function),
    );
    await expect(input).toHaveValue(
      "http://github.com/usestead/stead/pull/2369?notification_referrer_id=1",
    );
  },
};

/**
 * Use for leaving the field without linking. Escape clears and closes it, returns focus to its row, and goes no further: neither the details Sheet nor the page's shortcut that stops a running reply sees it. Leaving an empty field closes it; leaving one that holds text does not.
 *
 * @summary Escape, or leaving an empty field, cancels
 */
export const AddCancelled: Story = {
  tags: ["ai-generated"],
  play: async ({ args, canvas, canvasElement }) => {
    const body = canvasElement.ownerDocument.body;
    const input = await openField(canvas);
    const reached: Array<string> = [];

    const record = (event: KeyboardEvent) => reached.push(event.key);

    await userEvent.type(input, "github.com/usestead");
    await userEvent.click(body);
    await expect(input).toHaveValue("github.com/usestead");

    await userEvent.click(input);
    document.addEventListener("keydown", record);
    await userEvent.keyboard("{Escape}");
    document.removeEventListener("keydown", record);

    await expect(reached).toEqual([]);
    await expect(canvas.queryByRole("textbox")).toBeNull();
    await expect(
      canvas.getByRole("button", { name: "Link pull or merge request" }),
    ).toHaveFocus();
    await expect(await openField(canvas)).toHaveValue("");

    await userEvent.click(body);
    await expect(canvas.queryByRole("textbox")).toBeNull();
    await expect(args.onAdd).not.toHaveBeenCalled();
  },
};

/**
 * Use while an add is in flight: the field keeps the URL read-only beside a spinner, and a second Enter sends nothing.
 *
 * @summary An add in flight
 */
export const AddPending: Story = {
  tags: ["ai-generated"],
  render: function Render(args) {
    const [adding, setAdding] = useState(false);

    return (
      <ChangesSectionView
        {...args}
        adding={adding}
        onAdd={(url, onAdded) => {
          args.onAdd(url, onAdded);
          setAdding(true);
        }}
      />
    );
  },
  play: async ({ args, canvas }) => {
    const input = await openField(canvas);

    await userEvent.type(input, `${PR_URL}{Enter}`);
    await expect(
      await canvas.findByRole("status", { name: "Linking" }),
    ).toBeVisible();
    await expect(input).toHaveAttribute("readonly");

    await userEvent.keyboard("{Enter}");
    await expect(args.onAdd).toHaveBeenCalledOnce();
  },
};

/**
 * Use for an add the API refused: its sentence takes the line under the field as an alert, and the field keeps the URL. An edit retires the sentence, and the refused URL brings it back.
 *
 * @summary A refused add, in the server's words
 */
export const AddServerError: Story = {
  tags: ["ai-generated"],
  render: function Render(args) {
    const [addError, setAddError] = useState<string>();

    return (
      <ChangesSectionView
        {...args}
        addError={addError}
        onAdd={(url, onAdded) => {
          args.onAdd(url, onAdded);
          setAddError(REFUSAL);
        }}
      />
    );
  },
  play: async ({ canvas }) => {
    const input = await openField(canvas);

    await userEvent.type(input, `${PR_URL}{Enter}`);
    await expect(await canvas.findByRole("alert")).toHaveTextContent(REFUSAL);
    await expect(input).toHaveValue(PR_URL);

    // An edit retires the sentence; the refused URL brings it back.
    await userEvent.type(input, "{Backspace}");
    await expect(canvas.queryByRole("alert")).toBeNull();
    await userEvent.type(input, "9");
    await expect(canvas.getByRole("alert")).toHaveTextContent(REFUSAL);
  },
};
