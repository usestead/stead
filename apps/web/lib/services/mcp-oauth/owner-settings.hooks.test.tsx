// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi, type Mock } from "vitest";

import {
  jsonResponse,
  requestFromCall,
  stubFetch,
} from "../../test-support/fetch-stub";
import {
  useConnectOwnerMcpRow,
  useOwnerMcpSettings,
  useRemoveOwnerMcpRow,
  useSaveOwnerMcpServer,
} from "./owner-settings";

let fetchMock: Mock<typeof fetch>;

/** The lists answer empty; `answer` serves the one other request. */
function serve(answer: () => Response): void {
  fetchMock.mockImplementation(() => {
    const { method, url } = requestFromCall(
      fetchMock,
      fetchMock.mock.calls.length - 1,
    );

    const list = new URL(url).pathname.split("/").pop() ?? "";

    return Promise.resolve(
      method === "GET" ? jsonResponse({ [list]: [] }) : answer(),
    );
  });
}

beforeEach(() => {
  fetchMock = stubFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The hook next to a mounted page query, once its first load ended. */
async function mount<T>(useHook: () => T) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  const { result } = renderHook(
    () => ({ settings: useOwnerMcpSettings(), hook: useHook() }),
    { wrapper },
  );

  await waitFor(() => expect(result.current.settings.isSuccess).toBe(true));
  fetchMock.mockClear();

  return result;
}

const requests = () =>
  fetchMock.mock.calls.map((_, index) => {
    const { method, url } = requestFromCall(fetchMock, index);

    return `${method} ${new URL(url).pathname}`;
  });

const RELOAD = [
  "GET /api/v1/me/mcp/servers",
  "GET /api/v1/me/mcp/grants",
  "GET /api/v1/me/mcp/bindings",
];

const BODY = { name: "docs", url: "https://a.example", mode: "none" } as const;

it.each([
  [undefined, "POST /api/v1/me/mcp/servers"],
  ["one", "PUT /api/v1/me/mcp/servers/one"],
])("a save with the id %s sends %s and reloads the lists", async (id, sent) => {
  serve(() => jsonResponse({ id: "one" }));
  const result = await mount(useSaveOwnerMcpServer);

  await act(() => result.current.hook.mutateAsync({ id, body: BODY }));

  await waitFor(() => expect(requests()).toStrictEqual([sent, ...RELOAD]));
  await expect(requestFromCall(fetchMock, 0).json()).resolves.toStrictEqual(
    BODY,
  );
});

it("a removal that answers 404 still reloads the lists", async () => {
  serve(() => jsonResponse({ message: "Not found" }, 404));
  const result = await mount(useRemoveOwnerMcpRow);

  await act(() =>
    expect(
      result.current.hook.mutateAsync({ kind: "binding", id: "gone" }),
    ).rejects.toMatchObject({ status: 404 }),
  );

  await waitFor(() =>
    expect(requests()).toStrictEqual([
      "DELETE /api/v1/me/mcp/bindings/gone",
      ...RELOAD,
    ]),
  );
});

it.each([
  ["server", "POST /api/v1/me/mcp/servers/one/connect"],
  ["binding", "POST /api/v1/me/mcp/bindings/one/connect"],
] as const)("Connect on a %s sends %s and nothing else", async (kind, sent) => {
  serve(() => jsonResponse({ serverName: "docs" }));
  const result = await mount(useConnectOwnerMcpRow);

  await act(async () => {
    await expect(
      result.current.hook.mutateAsync({ kind, id: "one" }),
    ).resolves.toStrictEqual({ serverName: "docs" });
  });

  expect(requests()).toStrictEqual([sent]);
});
