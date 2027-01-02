import type {
  OwnedScheduleResponse,
  ScheduleResponse,
} from "../../api/generated/models";
import {
  emptyResponse,
  jsonResponse,
} from "../../test-support/fetch-responses";

export const SCHEDULE_CHAT_ID = "0197aaaa-0000-7000-8000-000000000001";

/** A weekday report whose next time is far away. */
export const weekdayReport: OwnedScheduleResponse = {
  id: "0197bbbb-0000-7000-8000-000000000001",
  number: 1,
  chatId: SCHEDULE_CHAT_ID,
  chatTitle: "Morning report",
  title: "Pull requests",
  prompt: "Summarize my open pull requests.",
  at: null,
  cron: "0 8 * * 1-5",
  timeZone: "Europe/Madrid",
  nextAt: "2099-01-05T07:00:00.000Z",
  pausedAt: null,
  problem: null,
};

/** The API's answer to a resume in an archived Chat. */
export const ARCHIVED_ANSWER = {
  statusCode: 409,
  message:
    "A schedule cannot resume in an archived Chat. Unarchive the Chat first.",
  code: "archived",
};

/**
 * Answers the schedule routes from `schedules`, as the API does. `refuse`
 * answers each change in place of a success. Returns what restores `fetch`.
 */
export function fakeSchedulesApi(
  schedules: ReadonlyArray<OwnedScheduleResponse>,
  refuse?: () => Response,
): () => void {
  const originalFetch = globalThis.fetch;
  let rows = [...schedules];

  const change = async (request: Request, id: string): Promise<Response> => {
    if (refuse) return refuse();

    if (request.method === "DELETE") {
      rows = rows.filter((row) => row.id !== id);

      return emptyResponse();
    }

    const paused = (await request.text()) === '{"paused":true}';

    rows = rows.map((row) =>
      row.id === id
        ? { ...row, pausedAt: paused ? "2026-12-31T09:00:00.000Z" : null }
        : row,
    );

    return jsonResponse<ScheduleResponse>(weekdayReport);
  };

  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    const chatId = /\/chats\/([^/]+)\/schedules$/u.exec(pathname)?.[1];

    if (chatId !== undefined)
      return jsonResponse({
        items: rows.filter((row) => row.chatId === chatId),
      });

    if (pathname.endsWith("/schedules")) return jsonResponse({ items: rows });

    const id = /\/schedules\/([^/]+)$/u.exec(pathname)?.[1];

    return id === undefined ? originalFetch(input, init) : change(request, id);
  };

  return () => {
    globalThis.fetch = originalFetch;
  };
}
