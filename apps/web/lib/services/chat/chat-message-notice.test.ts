import { describe, expect, it } from "vitest";

import {
  isChatMessageNoticePart,
  senderChatTitle,
} from "./chat-message-notice";
import {
  chatMessageItem,
  failureItem,
  relayItem,
  withPayload,
} from "./context-part-fixtures";

const { payload } = chatMessageItem.data;

describe("isChatMessageNoticePart", () => {
  it.each([
    ["written message", chatMessageItem],
    ["fallback relay", relayItem],
    ["failure notice", failureItem],
  ])(
    "accepts a stored %s with fields the client does not read",
    (_kind, item) => {
      expect(isChatMessageNoticePart(item)).toBe(true);
    },
  );

  it.each([
    ["a sender Chat without a title", { title: null }],
    ["the artifact of a long body", { artifactLocator: "artifact://write-3" }],
    ["the count of the characters left out", { omittedCharacters: 34_000 }],
  ])("accepts %s", (_case, change) => {
    expect(
      isChatMessageNoticePart(
        withPayload(chatMessageItem, { ...payload, ...change }),
      ),
    ).toBe(true);
  });

  it.each([
    ["an unknown kind", { kind: "other" }],
    ["a sender that would form another path", { senderChatId: "../settings" }],
    ["no title field", { title: undefined }],
    ["no body", { body: undefined }],
    ["a count that says nothing is left out", { omittedCharacters: 0 }],
  ])("refuses %s", (_case, change) => {
    expect(
      isChatMessageNoticePart(
        withPayload(chatMessageItem, { ...payload, ...change }),
      ),
    ).toBe(false);
  });

  it.each([
    ["a fallback relay without a body", relayItem, { body: undefined }],
    [
      "a fallback relay without the locator of its reply",
      relayItem,
      { replyLocator: undefined },
    ],
    [
      "a failure notice with an unknown status",
      failureItem,
      { endedRunStatus: "completed" },
    ],
    [
      "a failure notice without a status",
      failureItem,
      { endedRunStatus: undefined },
    ],
    [
      "a failure notice with a sender that would form another path",
      failureItem,
      { senderChatId: "../settings" },
    ],
  ])("refuses %s", (_case, item, change) => {
    expect(
      isChatMessageNoticePart(
        withPayload(item, { ...item.data.payload, ...change }),
      ),
    ).toBe(false);
  });

  it("refuses the item of another producer", () => {
    expect(
      isChatMessageNoticePart({
        ...chatMessageItem,
        data: { ...chatMessageItem.data, producer: "job" },
      }),
    ).toBe(false);
  });
});

describe("senderChatTitle", () => {
  it("keeps the title and names a Chat without one", () => {
    expect(senderChatTitle("Release planning")).toBe("Release planning");
    expect(senderChatTitle(null)).toBe("Untitled Chat");
  });
});
