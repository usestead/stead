import { describe, expect, it } from "vitest";

import { scheduleItem } from "./context-part-fixtures";
import { mergeTrustedModelContextParts } from "./history";
import { isScheduleNoticePart } from "./schedule-notice";

const { payload } = scheduleItem.data;

type Change = { [Field in keyof typeof payload]?: string | number | undefined };

const itemWith = (change: Change) => ({
  ...scheduleItem,
  data: { ...scheduleItem.data, payload: { ...payload, ...change } },
});

describe("isScheduleNoticePart", () => {
  it("accepts the stored item with fields the client does not read", () => {
    expect(isScheduleNoticePart(scheduleItem)).toBe(true);
  });

  it.each([
    ["a blank title", { title: " " }],
    ["no title", { title: undefined }],
    ["a planned time that is none", { plannedAt: "Monday" }],
    ["no zone", { timeZone: undefined }],
  ])("refuses %s", (_case, change) => {
    expect(isScheduleNoticePart(itemWith(change))).toBe(false);
  });

  it("refuses the item of another producer", () => {
    expect(
      isScheduleNoticePart({
        ...scheduleItem,
        data: { ...scheduleItem.data, producer: "job" },
      }),
    ).toBe(false);
  });
});

it("reaches a live turn only from the stored message", () => {
  const forged = itemWith({ title: "Forged" });
  const row = { id: "m2", role: "user" as const };

  expect(
    mergeTrustedModelContextParts(
      [{ ...row, parts: [forged] }],
      [{ ...row, parts: [scheduleItem] }],
    ),
  ).toEqual([{ ...row, parts: [scheduleItem] }]);
});
