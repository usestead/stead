import { afterEach, beforeEach, expect, it, vi, type Mock } from "vitest";

import {
  jsonResponse,
  requestFromCall,
  stubFetch,
} from "../../test-support/fetch-stub";
import {
  fetchOwnerMcpSettings,
  removeOwnerMcpRow,
  saveProblem,
} from "./owner-settings";

let fetchMock: Mock<typeof fetch>;

beforeEach(() => {
  fetchMock = stubFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function sent(index = 0) {
  const request = requestFromCall(fetchMock, index);

  return `${request.method} ${new URL(request.url).pathname}`;
}

it("reads the declarations, the logins, and the bindings together", async () => {
  fetchMock
    .mockResolvedValueOnce(jsonResponse({ servers: [{ id: "server-1" }] }))
    .mockResolvedValueOnce(jsonResponse({ grants: [{ id: "grant-1" }] }))
    .mockResolvedValueOnce(jsonResponse({ bindings: [{ id: "binding-1" }] }));

  await expect(fetchOwnerMcpSettings()).resolves.toStrictEqual({
    servers: [{ id: "server-1" }],
    grants: [{ id: "grant-1" }],
    bindings: [{ id: "binding-1" }],
  });

  expect([sent(0), sent(1), sent(2)]).toStrictEqual([
    "GET /api/v1/me/mcp/servers",
    "GET /api/v1/me/mcp/grants",
    "GET /api/v1/me/mcp/bindings",
  ]);
});

it.each([
  ["confirmed", false],
  ["failed", true],
  ["not_listed", true],
  ["not_attempted", true],
])(
  "a disconnected login with revocation %s reports %s as unconfirmed",
  async (revocation, revocationUnconfirmed) => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ revocation }));

    await expect(
      removeOwnerMcpRow({ kind: "grant", id: "one" }),
    ).resolves.toStrictEqual({ revocationUnconfirmed });
  },
);

it.each([
  ["server", "DELETE /api/v1/me/mcp/servers/one"],
  ["binding", "DELETE /api/v1/me/mcp/bindings/one"],
] as const)("removing a %s sends %s", async (kind, expected) => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

  await expect(removeOwnerMcpRow({ kind, id: "one" })).resolves.toStrictEqual({
    revocationUnconfirmed: false,
  });
  expect(sent()).toBe(expected);
});

it("a refused save says what to change", () => {
  expect(saveProblem({ status: 409, info: { reason: "name_taken" } })).toBe(
    "You already have a server with this name.",
  );
});

it("a failure without a known reason gives the general sentence", () => {
  expect(saveProblem(new Error("network"))).toBe(
    "Couldn't save the server. Check the fields and try again.",
  );
});
