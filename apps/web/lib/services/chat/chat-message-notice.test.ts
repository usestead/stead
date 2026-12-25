import { describe, expect, it } from "vitest";

import {
  isChatMessageNoticePart,
  senderChatTitle,
} from "./chat-message-notice";
import { chatMessageItem, withPayload } from "./context-part-fixtures";

const { payload } = chatMessageItem.data;

describe("isChatMessageNoticePart", () => {
  it("accepts a stored written message with fields the client does not read", () => {
    expect(isChatMessageNoticePart(chatMessageItem)).toBe(true);
  });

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
    ["another kind", { kind: "relay" }],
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
