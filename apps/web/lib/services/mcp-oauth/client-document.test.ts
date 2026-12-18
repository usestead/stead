import { describe, expect, it, vi } from "vitest";

import { fetchMcpClientMetadataDocument } from "./client-document";

const DOCUMENT = {
  client_id: "https://stead.example/oauth/mcp/client.json",
  client_name: "Stead",
  redirect_uris: ["https://stead.example/oauth/mcp/callback"],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
  application_type: "web",
};

function fakeFetch(response: Response) {
  return vi.fn<typeof fetch>(() => Promise.resolve(response));
}

describe("fetchMcpClientMetadataDocument", () => {
  it("returns the document the API sent, unchanged", async () => {
    const fetchImpl = fakeFetch(Response.json(DOCUMENT));

    expect(await fetchMcpClientMetadataDocument(fetchImpl)).toStrictEqual(
      DOCUMENT,
    );

    const request = fetchImpl.mock.calls[0]?.[0];

    expect(
      request instanceof Request ? new URL(request.url).pathname : "",
    ).toBe("/api/v1/oauth/mcp/client.json");
  });

  it("answers undefined when the API turned the document off", async () => {
    const fetchImpl = fakeFetch(new Response(null, { status: 404 }));

    expect(await fetchMcpClientMetadataDocument(fetchImpl)).toBeUndefined();
  });

  it("does not hide another failure", async () => {
    const fetchImpl = fakeFetch(new Response(null, { status: 502 }));

    await expect(
      fetchMcpClientMetadataDocument(fetchImpl),
    ).rejects.toMatchObject({
      status: 502,
    });
  });
});
