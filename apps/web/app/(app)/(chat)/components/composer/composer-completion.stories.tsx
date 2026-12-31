import { type ComponentProps, useState } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import {
  expect,
  fireEvent,
  fn,
  mocked,
  screen,
  spyOn,
  waitFor,
  within,
} from "storybook/test";

import { ChatProvider } from "@/contexts/chat-context";
import type {
  ChatCommandCollectionResponse,
  ChatResponse,
  SkillMentionCollectionResponse,
  SkillMentionResponse,
} from "@/lib/api/generated/models";
import { chatCommandsQueryKey } from "@/lib/services/chat/commands";
import { chatQueryKeys } from "@/lib/services/chat/queries";
import * as modelQueries from "@/lib/services/models/queries";
import { jsonResponse } from "@/lib/test-support/fetch-responses";

import { ChatComposer } from "./chat-composer";
import type { ComposerAttachments } from "./use-composer-attachments";
import type { ComposerLocation } from "./use-composer-location";

const useModelsQuery = mocked(modelQueries.useModelsQuery, { partial: true });

const CHAT_ID = "a5dc235e-1de8-4aad-84d8-e0e247b6a135";
const AT = "2026-12-31T00:00:00.000Z";

function skill(
  name: string,
  overrides: Partial<SkillMentionResponse> = {},
): SkillMentionResponse {
  return {
    name,
    description: `What ${name} does`,
    origin: "operator",
    ...overrides,
  };
}

const SKILLS = [
  skill("review-pr"),
  skill("technical-writing"),
  skill("report-pdf"),
  skill("review", { origin: "workspace" }),
  skill("pdf-forms"),
];

const COMMANDS: ChatCommandCollectionResponse = {
  items: [
    {
      name: "rename",
      argument: "[title]",
      description: "Rename this Chat, or let a model name it.",
      origin: "built-in",
    },
    {
      name: "compact",
      argument: "[focus]",
      description: "Replace earlier messages with a summary.",
      origin: "built-in",
    },
  ],
};

const NO_ATTACHMENTS: ComposerAttachments = {
  items: [],
  add: fn(),
  remove: fn(),
  retry: fn(),
  clear: fn(),
  restore: fn(),
  restoreFiles: fn(),
  accept: "image/png",
  attachDisabled: false,
  blockReason: null,
  sendBlocked: false,
};

const ATTACHED: ComposerAttachments = {
  ...NO_ATTACHMENTS,
  items: [
    {
      key: "shot",
      file: new File([], "shot.png", { type: "image/png" }),
      previewUrl: "",
      status: "ready",
    },
  ],
};

/** A new Chat that starts in a registered checkout. */
const IN_DIRECTORY: ComposerLocation = {
  workingDirectories: [],
  machineOptions: [],
  isolation: "reuse",
  checkouts: [],
  preview: { failed: false, refetch: fn() },
  selectWorkingDirectory: fn(),
  clearWorkingDirectory: fn(),
  selectIsolation: fn(),
  location: {
    repositoryId: "repo-1",
    executor: null,
    isolation: "reuse",
    isolationReason: "no_link",
    isolationChats: 0,
    warning: null,
    checkout: {
      id: "checkout-1",
      repositoryId: "repo-1",
      executorId: "nas",
      path: "machine://nas/srv/src/stead",
      kind: "main",
      parentCheckoutId: null,
      branch: "master",
      origin: "registered",
      worktreeBase: null,
      chatIds: [],
      leaseChatId: null,
      createdAt: AT,
      updatedAt: AT,
    },
  },
};

/** The stored Chat, as the header's read leaves it in the cache. */
function chatInWorkspace(generation: number): ChatResponse {
  return {
    id: CHAT_ID,
    ownerUserId: "u1",
    title: "Release",
    visibility: "private",
    createdAt: AT,
    updatedAt: AT,
    archivedAt: null,
    projectId: null,
    workspace: { root: `machine://nas/srv/${String(generation)}`, pin: null },
    workspaceGeneration: generation,
    modelSelection: null,
  };
}

// The mention list runs through the real query against a stubbed fetch.
const fetchMock = fn<typeof fetch>();
let queryClient: QueryClient;

function answerSkills(
  items: Array<SkillMentionResponse>,
  overrides: Partial<SkillMentionCollectionResponse> = {},
) {
  fetchMock.mockImplementation(() =>
    Promise.resolve(jsonResponse({ items, complete: true, ...overrides })),
  );
}

/** The path and query of each request, in order. */
function requests() {
  return fetchMock.mock.calls.map(([input]) => {
    const { pathname, search } = new URL(
      input instanceof Request ? input.url : input,
    );

    return `${pathname}${search}`;
  });
}

const MENTIONS = "/api/v1/skills/mentions";
const CHAT_MENTIONS = `${MENTIONS}?chatId=${CHAT_ID}`;

/** The composer over a draft that changes, with a control before it. */
function DraftingComposer({
  input: initial,
  onInputChange,
  ...args
}: ComponentProps<typeof ChatComposer>) {
  const [input, setInput] = useState(initial);

  return (
    <>
      <button type="button">Before the composer</button>
      <ChatComposer
        {...args}
        input={input}
        onInputChange={(value) => {
          setInput(value);
          onInputChange(value);
        }}
      />
    </>
  );
}

const meta = {
  title: "app/(chat)/composer/ComposerCompletion",
  component: ChatComposer,
  tags: ["autodocs"],
  beforeEach: () => {
    useModelsQuery.mockReturnValue({
      data: {
        defaultSelector: "system:openai:model-one",
        models: [
          {
            id: "system:openai:model-one",
            source: "system",
            name: "Model One",
            contextWindowTokens: 128_000,
            input: ["text"],
          },
        ],
        roles: [],
      },
      isError: false,
      isPending: false,
    });
    queryClient = new QueryClient();
    queryClient.setQueryData(chatQueryKeys.detail(CHAT_ID), chatInWorkspace(1));
    queryClient.setQueryData(chatCommandsQueryKey, COMMANDS);
    const originalFetch = globalThis.fetch;
    fetchMock.mockReset();
    globalThis.fetch = fetchMock;
    answerSkills(SKILLS);

    return () => {
      globalThis.fetch = originalFetch;
    };
  },
  render: (args) => <DraftingComposer {...args} />,
  decorators: [
    (Story) => (
      <QueryClientProvider client={queryClient}>
        <ChatProvider>
          <div className="flex h-screen flex-col justify-end">
            <Story />
          </div>
        </ChatProvider>
      </QueryClientProvider>
    ),
  ],
  args: {
    chatId: CHAT_ID,
    chatStored: true,
    input: "",
    onInputChange: fn(),
    // The page's real handler prevents the native submit; so must this spy,
    // or the frame navigates away.
    onSubmit: fn((event: React.FormEvent<HTMLFormElement>) =>
      event.preventDefault(),
    ),
    onStop: fn(),
    onDeliver: fn(),
    status: "ready",
    modelReadyForSend: true,
    modelSendUnavailableReason: null,
    attachments: NO_ATTACHMENTS,
  },
  parameters: {
    layout: "fullscreen",
    // Axe misreads the focus guards of an open Base UI popup, as in the Send
    // menu story of the composer.
    a11y: {
      config: { rules: [{ id: "aria-hidden-focus", enabled: false }] },
    },
  },
} satisfies Meta<typeof ChatComposer>;

export default meta;

type Story = StoryObj<typeof meta>;

function field(canvas: ReturnType<typeof within>): HTMLTextAreaElement {
  return canvas.getByPlaceholderText("Describe a task or ask a question");
}

/** The names on the list, from top to bottom. */
function listed() {
  return screen
    .getAllByRole("option")
    .map((option) => option.id.replace(/^.*?-/u, ""));
}

function highlighted() {
  return screen.getByRole("option", { selected: true });
}

async function noList() {
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
}

/** Waits for the list `name`, faded in and answered. */
async function openList(name: "Commands" | "Skills") {
  const list = await screen.findByRole("listbox", { name });
  await waitFor(() => expect(list).toBeVisible());

  return list;
}

/**
 * `/` in a stored Chat lists its commands, each with its argument and what it
 * does. The field keeps the focus and its role, and names the list and the
 * highlighted entry. A live region tells the number of entries, and the Send
 * button stays reachable.
 *
 * @summary a slash lists the commands of the Chat
 */
export const SlashListsCommands: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "/");

    const list = await openList("Commands");
    await expect(
      within(list).getByRole("option", { name: /^\/rename \[title\]/ }),
    ).toBeVisible();
    await expect(
      within(list).getByRole("option", { name: /^\/compact \[focus\]/ }),
    ).toBeVisible();
    await expect(canvas.getByText("2 commands.")).toBeInTheDocument();
    await expect(canvas.getByRole("textbox")).toBe(input);
    await expect(screen.queryByRole("dialog")).toBeNull();
    await expect(input).toHaveFocus();
    await expect(input).toHaveAttribute("aria-autocomplete", "list");
    await expect(input).toHaveAttribute("aria-controls", list.id);

    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect(highlighted()).toHaveTextContent(/^\/compact/);
    await expect(input).toHaveAttribute(
      "aria-activedescendant",
      highlighted().id,
    );
    await expect(
      canvas.getByRole("button", { name: "Send message" }),
    ).toBeEnabled();
    await expect(fetchMock).not.toHaveBeenCalled();
  },
};

/**
 * The commands come from the API. One that was added after this version of the
 * web client is on the list like every other one, and a choice inserts it.
 *
 * @summary a command that the web client does not know
 */
export const CommandFromTheServer: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    queryClient.removeQueries({ queryKey: chatCommandsQueryKey });
    fetchMock.mockResolvedValue(
      jsonResponse({
        items: [
          ...COMMANDS.items,
          {
            name: "deploy",
            argument: "[target]",
            description: "Deploys a target.",
            origin: "built-in",
          },
        ],
      }),
    );
  },
  play: async ({ canvas, userEvent }) => {
    const input = field(canvas);
    await waitFor(() => expect(requests()).toEqual(["/api/v1/commands"]));
    await userEvent.type(input, "/dep");
    const list = await openList("Commands");
    await expect(
      within(list).getByRole("option", { name: /^\/deploy \[target\]/ }),
    ).toBeVisible();

    await userEvent.keyboard("{Tab}");
    await expect(input).toHaveValue("/deploy ");
  },
};

/**
 * The list sits above the message card, as wide as the card.
 *
 * @summary the list sits above the message card
 */
export const ListSitsAboveTheCard: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "/");
    const list = await openList("Commands");

    await waitFor(() => {
      const card = input.closest("form")!.getBoundingClientRect();
      const popup = list.parentElement!.getBoundingClientRect();
      expect(popup.bottom).toBeLessThanOrEqual(card.top);
      expect(Math.abs(popup.width - card.width)).toBeLessThan(2);
    });
  },
};

/**
 * A slash before text that exists completes the command and keeps the text,
 * with one space between them.
 *
 * @summary a slash before existing text keeps it
 */
export const SlashBeforeExistingText: Story = {
  tags: ["ai-generated"],
  args: { input: "the release" },
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "/", { initialSelectionStart: 0 });
    await openList("Commands");
    await userEvent.click(screen.getByRole("option", { name: /^\/rename/ }));

    await expect(input).toHaveValue("/rename the release");
    await expect(input.selectionStart).toBe("/rename ".length);
    await expect(args.onSubmit).not.toHaveBeenCalled();
  },
};

/**
 * A Chat that does not exist yet runs no command, so `/` opens no list.
 *
 * @summary no commands before the first message
 */
export const NewChatHasNoCommands: Story = {
  tags: ["ai-generated"],
  args: { chatStored: false },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(field(canvas), "/");
    await noList();
  },
};

/**
 * A command with an attachment is rejected, so `/` opens no list beside one.
 *
 * @summary no commands with an attachment
 */
export const AttachmentHasNoCommands: Story = {
  tags: ["ai-generated"],
  args: { attachments: ATTACHED },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(field(canvas), "/");
    await noList();
  },
};

/**
 * A path is no command: no list stays open, and Enter sends the text.
 *
 * @summary a path is sent as text
 */
export const PathIsNoCommand: Story = {
  tags: ["ai-generated"],
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "/etc/hosts");
    await noList();
    await userEvent.keyboard("{Enter}");

    await expect(args.onSubmit).toHaveBeenCalledOnce();
    await expect(input).toHaveValue("/etc/hosts");
  },
};

/**
 * The list completes the name of a command, not its argument.
 *
 * @summary no list in the argument of a command
 */
export const ArgumentHasNoList: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(field(canvas), "/rename Rel");
    await noList();
    // A command is no message, so a mention in it loads no skill.
    await userEvent.type(field(canvas), " $");
    await noList();
    await expect(requests()).toHaveLength(0);
  },
};

/**
 * Enter on a part of a name inserts the command with a space and sends
 * nothing.
 *
 * @summary Enter completes a part of a name
 */
export const EnterCompletesAPart: Story = {
  tags: ["ai-generated"],
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "/ren");
    await openList("Commands");
    await userEvent.keyboard("{Enter}");

    await expect(input).toHaveValue("/rename ");
    await expect(args.onSubmit).not.toHaveBeenCalled();
    await noList();
  },
};

/**
 * On a complete name nothing is left to insert, so Enter sends.
 *
 * @summary Enter sends a complete name
 */
export const EnterSendsACompleteName: Story = {
  tags: ["ai-generated"],
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "/compact");
    await openList("Commands");
    await userEvent.keyboard("{Enter}");

    await expect(args.onSubmit).toHaveBeenCalledOnce();
    await expect(input).toHaveValue("/compact");
  },
};

/**
 * `$` in a sentence lists the skills whose names match, and marks those of the
 * Workspace. The page reads them at the first `$`, for the stored Chat.
 *
 * @summary a dollar sign lists the matching skills
 */
export const DollarListsSkills: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "Compare these with ");
    await expect(fetchMock).not.toHaveBeenCalled();
    await userEvent.type(input, "$re");

    await openList("Skills");
    await expect(listed()).toEqual(["report-pdf", "review", "review-pr"]);
    await expect(
      screen.getByRole("option", {
        name: "$review Workspace What review does",
      }),
    ).toBeVisible();
    await expect(
      screen.getByRole("option", { name: "$report-pdf What report-pdf does" }),
    ).toBeVisible();
    await expect(requests()).toEqual([CHAT_MENTIONS]);
  },
};

/**
 * An amount of money is no mention.
 *
 * @summary no list for an amount of money
 */
export const MoneyIsNoSkill: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(field(canvas), "it costs $");
    await openList("Skills");
    await userEvent.keyboard("5");
    await noList();
  },
};

/**
 * The API reads no mention in code, so `$` opens no list in a fenced block or
 * in a closed inline span.
 *
 * @summary no list in code
 */
export const CodeHasNoSkills: Story = {
  tags: ["ai-generated"],
  args: { input: "run `echo ` now\n```\n" },
  play: async ({ canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$", { initialSelectionStart: 10 });
    await expect(input).toHaveValue("run `echo $` now\n```\n");
    await noList();
    await userEvent.type(input, "$");
    await noList();
    await expect(fetchMock).not.toHaveBeenCalled();
  },
};

/**
 * A list that is not complete says so under the skills it has. Enter then
 * sends the name that the owner typed, because it can be a missing skill.
 *
 * @summary an incomplete list says so and does not take Enter
 */
export const IncompleteListSaysSo: Story = {
  tags: ["ai-generated"],
  beforeEach: () => answerSkills([skill("deploy-prod")], { complete: false }),
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$deploy");
    await openList("Skills");
    await expect(listed()).toEqual(["deploy-prod"]);
    await expect(
      canvas.getByText("1 skill. Some skills could not be read."),
    ).toBeInTheDocument();
    await expect(
      screen.getByText("Some skills could not be read."),
    ).toBeVisible();

    await userEvent.keyboard("{Enter}");
    await expect(args.onSubmit).toHaveBeenCalledOnce();
    await expect(input).toHaveValue("$deploy");

    // Tab always chooses.
    await userEvent.keyboard("{Tab}");
    await expect(input).toHaveValue("$deploy-prod ");
  },
};

/**
 * Once the owner moves the highlight, Enter chooses in an incomplete list too.
 *
 * @summary a moved highlight takes Enter in an incomplete list
 */
export const MovedHighlightTakesEnter: Story = {
  tags: ["ai-generated"],
  beforeEach: () => answerSkills([skill("deploy-prod")], { complete: false }),
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$deploy");
    await openList("Skills");
    await userEvent.keyboard("{ArrowDown}{Enter}");

    await expect(input).toHaveValue("$deploy-prod ");
    await expect(args.onSubmit).not.toHaveBeenCalled();
  },
};

/**
 * A failed request says so, and every key but Escape stays with the field:
 * Enter sends. The next `$` reads the list again.
 *
 * @summary a failed request says so and is read again
 */
export const FailedRequestIsReadAgain: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse({ message: "Too many requests" }, 429)),
    );
  },
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$re");
    await expect(
      await screen.findByText("The skills could not be loaded."),
    ).toBeInTheDocument();
    await noList();
    await userEvent.keyboard("{Enter}");
    await expect(args.onSubmit).toHaveBeenCalledOnce();
    await expect(requests()).toHaveLength(1);

    answerSkills(SKILLS);
    await userEvent.type(input, " $re");
    await openList("Skills");
    await expect(requests()).toEqual([CHAT_MENTIONS, CHAT_MENTIONS]);
    await expect(
      screen.queryByText("The skills could not be loaded."),
    ).toBeNull();
  },
};

/** Answers the read that the current story holds open. */
let answerHeld: (response: Response) => void = () => {};

function holdSkills() {
  fetchMock.mockImplementation(
    () =>
      new Promise<Response>((resolve) => {
        answerHeld = resolve;
      }),
  );
}

/**
 * The list says that it loads. Escape closes it for that trigger, so a late
 * answer does not open it; the trigger typed again does.
 *
 * @summary Escape keeps the list closed for a late answer
 */
export const EscapeOutlivesALateAnswer: Story = {
  tags: ["ai-generated"],
  beforeEach: holdSkills,
  play: async ({ canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$");
    await expect(
      await screen.findByText("Loading skills…"),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect(screen.queryByText("Loading skills…")).toBeNull();
    await expect(input).toHaveValue("$");

    answerHeld(jsonResponse({ items: SKILLS, complete: true }));
    await waitFor(() =>
      expect(queryClient.isFetching({ queryKey: ["skill-mentions"] })).toBe(0),
    );
    await userEvent.keyboard("r");
    await noList();

    await userEvent.keyboard("{Backspace}{Backspace}$");
    await openList("Skills");
  },
};

/**
 * With no skill to offer and nothing to say, no list opens.
 *
 * @summary no list without skills
 */
export const NoSkillsNoList: Story = {
  tags: ["ai-generated"],
  beforeEach: () => answerSkills([]),
  play: async ({ canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$");
    await waitFor(() =>
      expect(screen.queryByText("Loading skills…")).toBeNull(),
    );
    await expect(requests()).toHaveLength(1);
    await expect(input).not.toHaveAttribute("aria-activedescendant");
    await expect(screen.queryByRole("group", { name: "Skills" })).toBeNull();
  },
};

/**
 * A new Chat in a chosen working directory lists the operator's skills and
 * says that those of the Workspace come later. Its request names no Chat, and
 * Enter sends the name as typed.
 *
 * @summary a new Chat says that Workspace skills come later
 */
export const NewChatInADirectory: Story = {
  tags: ["ai-generated"],
  args: { chatStored: false, location: IN_DIRECTORY },
  beforeEach: () => answerSkills([skill("deploy-prod")]),
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$deploy");
    await openList("Skills");
    await expect(
      screen.getByText("Skills of the Workspace show after the first message."),
    ).toBeVisible();
    await expect(requests()).toEqual([MENTIONS]);
    await userEvent.keyboard("{Enter}");

    await expect(args.onSubmit).toHaveBeenCalledOnce();
    await expect(input).toHaveValue("$deploy");
  },
};

/**
 * In another Workspace the list holds its skills only.
 *
 * @summary another Workspace has its own skills
 */
export const AnotherWorkspaceIsReadAgain: Story = {
  tags: ["ai-generated"],
  beforeEach: () => answerSkills([skill("old-skill")]),
  play: async ({ canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$");
    await openList("Skills");
    await expect(listed()).toEqual(["old-skill"]);

    holdSkills();
    queryClient.setQueryData(chatQueryKeys.detail(CHAT_ID), chatInWorkspace(2));
    await userEvent.type(input, " $");
    await expect(
      await screen.findByText("Loading skills…"),
    ).toBeInTheDocument();
    await noList();
    answerHeld(jsonResponse({ items: [skill("new-skill")], complete: true }));
    await openList("Skills");
    await expect(listed()).toEqual(["new-skill"]);
  },
};

/**
 * A choice in the middle of a text replaces the token only, uses the space
 * that follows, and sends nothing.
 *
 * @summary a choice keeps the text around the token
 */
export const ChoiceInTheMiddle: Story = {
  tags: ["ai-generated"],
  args: { input: "use $t for this" },
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "e", { initialSelectionStart: 6 });
    await openList("Skills");
    await userEvent.keyboard("{Tab}");

    await expect(input).toHaveValue("use $technical-writing for this");
    await expect(input.selectionStart).toBe("use $technical-writing ".length);
    await expect(input.selectionEnd).toBe(input.selectionStart);
    await expect(input).toHaveFocus();
    await expect(args.onSubmit).not.toHaveBeenCalled();
    await expect(args.onDeliver).not.toHaveBeenCalled();
  },
};

/**
 * One undo restores the text from before a choice. The story runs the undo of
 * the browser itself, because a simulated Ctrl+Z reaches no undo history; the
 * end-to-end test presses the keys.
 *
 * @summary one undo restores the text before the choice
 */
export const UndoRestoresTheDraft: Story = {
  tags: ["ai-generated"],
  args: { input: "use $t for this" },
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "e", { initialSelectionStart: 6 });
    await openList("Skills");
    await userEvent.keyboard("{Enter}");
    await expect(input).toHaveValue("use $technical-writing for this");

    document.execCommand("undo");
    await expect(input).toHaveValue("use $te for this");
    await expect(args.onInputChange).toHaveBeenLastCalledWith(
      "use $te for this",
    );
  },
};

/**
 * A browser that refuses the insertion as an edit still gets the choice.
 *
 * @summary a choice works without the insertion command
 */
export const ChoiceWithoutTheCommand: Story = {
  tags: ["ai-generated"],
  args: { input: "use $t for this" },
  beforeEach: () => {
    const command = spyOn(document, "execCommand").mockReturnValue(false);

    return () => command.mockRestore();
  },
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "e", { initialSelectionStart: 6 });
    await openList("Skills");
    await userEvent.keyboard("{Enter}");

    await expect(input).toHaveValue("use $technical-writing for this");
    await expect(input.selectionStart).toBe("use $technical-writing ".length);
    await expect(args.onInputChange).toHaveBeenLastCalledWith(
      "use $technical-writing for this",
    );
  },
};

/**
 * With no match the list is closed, and Enter sends.
 *
 * @summary Enter sends when nothing matches
 */
export const NothingMatches: Story = {
  tags: ["ai-generated"],
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$");
    await openList("Skills");
    await userEvent.keyboard("zzz");
    await noList();
    await userEvent.keyboard("{Enter}");

    await expect(args.onSubmit).toHaveBeenCalledOnce();
    await expect(input).toHaveValue("$zzz");
  },
};

/**
 * A key with a modifier belongs to the field: during a Run, Mod+Enter queues
 * the message as it is with the list open.
 *
 * @summary Mod+Enter queues with the list open
 */
export const QueueWithTheListOpen: Story = {
  tags: ["ai-generated"],
  args: { status: "streaming" },
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$re");
    await openList("Skills");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");

    await expect(args.onDeliver).toHaveBeenCalledOnce();
    await expect(args.onDeliver).toHaveBeenCalledWith("queue");
    await expect(args.onSubmit).not.toHaveBeenCalled();
    await expect(input).toHaveValue("$re");
  },
};

/**
 * Shift+Tab moves the focus back and changes nothing. The list closes with
 * the focus gone.
 *
 * @summary Shift+Tab leaves the field
 */
export const ShiftTabMovesBack: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$re");
    await openList("Skills");
    await userEvent.tab({ shift: true });

    await expect(
      canvas.getByRole("button", { name: "Before the composer" }),
    ).toHaveFocus();
    await expect(input).toHaveValue("$re");
    await noList();
  },
};

/**
 * The keys of an active IME composition belong to the field.
 *
 * @summary the list takes no key of an IME composition
 */
export const CompositionKeepsItsKeys: Story = {
  tags: ["ai-generated"],
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$re");
    await openList("Skills");
    const first = highlighted().id;

    for (const key of ["ArrowDown", "Enter", "Tab", "Escape"]) {
      // `fireEvent` answers false for an event whose default was prevented.
      await expect([
        key,
        await fireEvent.keyDown(input, { key, isComposing: true }),
      ]).toEqual([key, true]);
    }

    await expect(fireEvent.keyDown(input, { key: "Enter", keyCode: 229 })).toBe(
      true,
    );
    await expect(highlighted().id).toBe(first);
    await expect(input).toHaveValue("$re");
    await expect(args.onSubmit).not.toHaveBeenCalled();
  },
};

/**
 * The highlight moves to a longer name, and Enter chooses it although the
 * typed name is complete too.
 *
 * @summary Enter chooses a longer name that is highlighted
 */
export const LongerNameHighlighted: Story = {
  tags: ["ai-generated"],
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$review");
    await openList("Skills");
    await expect(listed()).toEqual(["review", "review-pr"]);
    await userEvent.keyboard("{ArrowDown}{Enter}");

    await expect(input).toHaveValue("$review-pr ");
    await expect(args.onSubmit).not.toHaveBeenCalled();
  },
};

/**
 * The start of a name comes before the start of a part, and each change of
 * the token highlights the first entry again.
 *
 * @summary the best match is first and highlighted
 */
export const BestMatchFirst: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "$");
    await openList("Skills");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect(highlighted()).toHaveTextContent(/^\$reviewWorkspace/);
    await userEvent.keyboard("p");
    await expect(listed()).toEqual(["pdf-forms", "report-pdf", "review-pr"]);
    await expect(highlighted()).toHaveTextContent(/^\$pdf-forms/);
    await userEvent.keyboard("df");
    await expect(listed()).toEqual(["pdf-forms", "report-pdf"]);
    await expect(highlighted()).toHaveTextContent(/^\$pdf-forms/);
  },
};

/**
 * The list holds every match and scrolls to the highlighted one.
 *
 * @summary a long list scrolls to the highlight
 */
export const LongListScrolls: Story = {
  tags: ["ai-generated"],
  parameters: {
    a11y: {
      config: {
        rules: [
          { id: "aria-hidden-focus", enabled: false },
          // The arrow keys of the message field scroll the list.
          { id: "scrollable-region-focusable", enabled: false },
        ],
      },
    },
  },
  beforeEach: () =>
    answerSkills(
      Array.from({ length: 40 }, (_, index) =>
        skill(`skill-${String(index).padStart(2, "0")}`),
      ),
    ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(field(canvas), "$");
    const list = await openList("Skills");
    await expect(listed()).toHaveLength(40);
    await userEvent.keyboard("{ArrowUp}");
    await expect(highlighted()).toHaveTextContent(/^\$skill-39/);

    const visible = () => {
      const box = list.getBoundingClientRect();
      const entry = highlighted().getBoundingClientRect();
      expect(entry.top).toBeGreaterThanOrEqual(box.top);
      expect(entry.bottom).toBeLessThanOrEqual(box.bottom);
    };

    await waitFor(visible);
    await userEvent.keyboard("s");
    await expect(highlighted()).toHaveTextContent(/^\$skill-00/);
    await waitFor(visible);
  },
};

/**
 * Only a change of the text opens a list: a click into a name opens none, and
 * a selected range closes an open one.
 *
 * @summary a moved caret opens no list
 */
export const CaretOpensNoList: Story = {
  tags: ["ai-generated"],
  args: { input: "ask $review now" },
  play: async ({ canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.pointer({ keys: "[MouseLeft]", target: input, offset: 8 });
    await expect(input.selectionStart).toBe(8);
    await noList();
    await expect(fetchMock).not.toHaveBeenCalled();

    await userEvent.type(input, " $re");
    await openList("Skills");
    await userEvent.pointer([
      { keys: "[MouseLeft>]", target: input, offset: 18 },
      { offset: 19 },
      { keys: "[/MouseLeft]" },
    ]);
    await expect(input.selectionEnd - input.selectionStart).toBe(1);
    await noList();
  },
};

/** A phone: no fine pointer and no hover. */
function onAPhone() {
  const matchMedia = window.matchMedia.bind(window);

  const media = spyOn(window, "matchMedia").mockImplementation((query) =>
    matchMedia(query === "(pointer: coarse) and (hover: none)" ? "all" : query),
  );

  return () => media.mockRestore();
}

/**
 * On a phone a tap inserts the entry and leaves the focus in the field, so
 * the keyboard stays open. Enter adds a line, also while the list is open.
 *
 * @summary a tap chooses on a phone
 */
export const TapOnAPhone: Story = {
  tags: ["ai-generated"],
  beforeEach: onAPhone,
  play: async ({ args, canvas, userEvent }) => {
    const input = field(canvas);
    const blurred = fn();
    input.addEventListener("blur", blurred);
    await userEvent.type(input, "$te");
    await openList("Skills");
    await userEvent.pointer({
      keys: "[TouchA]",
      target: screen.getByRole("option", { name: /^\$technical-writing/ }),
    });
    await expect(input).toHaveValue("$technical-writing ");
    await expect(input).toHaveFocus();
    await expect(blurred).not.toHaveBeenCalled();

    await userEvent.clear(input);
    await userEvent.type(input, "/ren");
    await openList("Commands");
    await userEvent.keyboard("{Enter}");
    await expect(input).toHaveValue("/ren\n");
    await expect(args.onSubmit).not.toHaveBeenCalled();
  },
};

/**
 * The description of a skill comes from a repository, so it shows as plain
 * text.
 *
 * @summary markup in a description stays text
 */
export const DescriptionIsPlainText: Story = {
  tags: ["ai-generated"],
  beforeEach: () =>
    answerSkills([
      skill("deploy", {
        description: "<b>Deploy</b> [now](https://example.com)",
        origin: "workspace",
      }),
    ]),
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(field(canvas), "$");
    const list = await openList("Skills");
    await expect(
      within(list).getByText("<b>Deploy</b> [now](https://example.com)"),
    ).toBeVisible();
    await expect(within(list).queryByRole("link")).toBeNull();
  },
};

/**
 * A locked composer, as in an archived Chat, takes no text and so opens no
 * list.
 *
 * @summary a locked composer has no list
 */
export const LockedComposerHasNoList: Story = {
  tags: ["ai-generated"],
  args: { disabled: true },
  play: async ({ canvas, userEvent }) => {
    const input = field(canvas);
    await userEvent.type(input, "/");
    await expect(input).toHaveValue("");
    await noList();
  },
};

/** Locks the composer at the submit, as a create does, until it fails. */
let failCreate: () => void = () => {};

function CreatingComposer(args: ComponentProps<typeof ChatComposer>) {
  const [creating, setCreating] = useState(false);

  return (
    <DraftingComposer
      {...args}
      disabled={creating}
      onSubmit={(event) => {
        event.preventDefault();
        failCreate = () => setCreating(false);
        setCreating(true);
      }}
    />
  );
}

/**
 * A failed create unlocks the composer with the same draft. That is no change
 * of the text by the owner, so the list stays closed.
 *
 * @summary a failed create does not open the list again
 */
export const FailedCreateKeepsTheListClosed: Story = {
  tags: ["ai-generated"],
  args: { chatStored: false, location: IN_DIRECTORY },
  render: (args) => <CreatingComposer {...args} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(field(canvas), "$review");
    await openList("Skills");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(field(canvas)).toBeDisabled());
    await noList();

    failCreate();
    await waitFor(() => expect(field(canvas)).toBeEnabled());
    await expect(field(canvas)).toHaveValue("$review");
    await expect(screen.queryByRole("listbox")).toBeNull();
  },
};
