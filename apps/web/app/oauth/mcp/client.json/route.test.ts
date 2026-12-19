import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

const DOCUMENT = {
  client_id: "https://stead.example/oauth/mcp/client.json",
  redirect_uris: ["https://stead.example/oauth/mcp/callback"],
};

describe("GET /oauth/mcp/client.json", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the API document unchanged", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(DOCUMENT));

    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual(DOCUMENT);
    expect(response.headers.get("content-type")).toContain("application/json");
  });

  it("answers 404 when the API turned the document off", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 404 }),
    );

    const response = await GET();

    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
  });
});
