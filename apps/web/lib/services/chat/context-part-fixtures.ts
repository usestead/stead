/* Stored context-item fixtures shared by the context-part validator tests, the history loader tests, and the transcript stories. Not imported by production code. */

import type { DroppedChatMessageResponse } from "../../api/generated/models";

export const instructionsItem = {
  type: "data-context" as const,
  data: {
    v: 1 as const,
    producer: "instructions" as const,
    form: "notice" as const,
    runId: "a5dc235e-1de8-4aad-84d8-e0e247b6a135",
    payload: {
      files: [
        {
          path: "/home/u/repo/apps/api/AGENTS.md",
          canonicalPath: "/home/u/repo/AGENTS.md",
          truncated: true,
        },
      ],
      denied: ["/srv/AGENTS.md"],
    },
    text: '<system-reminder producer="instructions" form="notice">loaded</system-reminder>',
  },
};

export const switchPart = {
  type: "data-context" as const,
  data: {
    v: 1 as const,
    producer: "effective-context-change" as const,
    form: "notice" as const,
    runId: "a5dc235e-1de8-4aad-84d8-e0e247b6a135",
    payload: {
      cause: "model" as const,
      fromModelId: "system:openai:model-a",
      toModelId: "custom:anthropic:model-b",
    },
    text: '<system-reminder producer="effective-context-change" form="notice">model changed</system-reminder>',
  },
};

export const failoverPart = {
  type: "data-context" as const,
  data: {
    v: 1 as const,
    producer: "effective-context-change" as const,
    form: "notice" as const,
    runId: "a5dc235e-1de8-4aad-84d8-e0e247b6a135",
    payload: {
      cause: "failover" as const,
      fromModelId: "system:openai:model-a",
      toModelId: "custom:anthropic:model-b",
      failureClass: "overloaded" as const,
    },
    text: '<system-reminder producer="effective-context-change" form="notice">model failed over</system-reminder>',
  },
};

export const promptImportsItem = {
  type: "data-context" as const,
  data: {
    v: 1 as const,
    producer: "prompt-imports" as const,
    form: "notice" as const,
    runId: "a5dc235e-1de8-4aad-84d8-e0e247b6a135",
    payload: {
      imports: [
        {
          locator: "docs/GUIDE.md",
          resolved: "/home/u/repo/docs/GUIDE.md",
          outcome: "imported" as const,
        },
        {
          locator: "~/long.md",
          outcome: "imported" as const,
          truncated: true,
        },
        { locator: "/srv/secret.md", outcome: "denied" as const },
        { locator: "missing.md", outcome: "failed" as const },
      ],
      omitted: ["extra.md"],
    },
  },
};

/** A written Chat-to-Chat message as the API stores it, with the payload
 *  fields the client does not read. */
export const chatMessageItem = {
  type: "data-context" as const,
  data: {
    v: 1 as const,
    producer: "chat-message" as const,
    form: "notice" as const,
    runId: "a5dc235e-1de8-4aad-84d8-e0e247b6a135",
    payload: {
      kind: "written" as const,
      senderChatId: "3f9b2ab7-8ba1-4f34-9a4e-0f6e3f6a2b10",
      sourceRunId: "5c1f8a52-0d5e-4c8b-8f43-6a0f2f7f1b77",
      relation: "started" as const,
      title: "Release planning",
      body: "Please review the release notes.\nReply with the two weakest entries.",
    },
    text: '<system-reminder producer="chat-message" form="notice">model-facing text</system-reminder>',
  },
};

const { senderChatId, sourceRunId, title } = chatMessageItem.data.payload;

/** The final reply of a Run in another Chat that answered a message of this
 *  Chat. */
export const relayItem = {
  ...chatMessageItem,
  data: {
    ...chatMessageItem.data,
    payload: {
      kind: "relay" as const,
      senderChatId,
      sourceRunId,
      relation: "started" as const,
      title,
      body: "Done: 3 files changed",
      replyLocator: `chat://${senderChatId}/7`,
    },
  },
};

/** The notice that such a Run did not complete. */
export const failureItem = {
  ...chatMessageItem,
  data: {
    ...chatMessageItem.data,
    payload: {
      kind: "failure" as const,
      senderChatId,
      sourceRunId,
      relation: "started" as const,
      title,
      endedRunStatus: "expired" as const,
    },
  },
};

/** The relay that Stead dropped when a Run of this Chat ended. */
export const droppedRelay: DroppedChatMessageResponse = {
  runId: "11111111-1111-4111-8111-111111111111",
  messageId: "user-turn",
  kind: "relay",
  reason: "write_chain_limit",
  recipientChatId: senderChatId,
  recipientTitle: title,
};

/** The same item with one nested value replaced, so each rejection differs
 *  from a valid part in exactly one way. */
export const withPayload = <Item extends { data: object }>(
  item: Item,
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- test fixture: each case deliberately hands the parser a malformed payload it must reject, so there is no valid domain type to accept here.
  payload: unknown,
) => ({
  ...item,
  data: { ...item.data, payload },
});

/** The item of a turn that a schedule started, as the API stores it. */
export const scheduleItem = {
  type: "data-context" as const,
  data: {
    v: 1 as const,
    producer: "schedule" as const,
    form: "notice" as const,
    runId: "a5dc235e-1de8-4aad-84d8-e0e247b6a135",
    payload: {
      number: 2,
      title: "Pull requests",
      instruction: "Summarize my open pull requests.",
      plannedAt: "2027-01-04T07:00:00.000Z",
      timeZone: "Europe/Madrid",
    },
    text: '<system-reminder producer="schedule" form="notice">model-facing text</system-reminder>',
  },
};
