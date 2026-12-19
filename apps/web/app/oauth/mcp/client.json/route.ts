import { fetchMcpClientMetadataDocument } from "../../../../lib/services/mcp-oauth/client-document";

// The document follows the API's configuration, which the build cannot see.
export const dynamic = "force-dynamic";

/**
 * `/oauth/mcp/client.json`: the OAuth client id of this installation. An
 * authorization server fetches it, so it is public and the proxy skips it
 * (`.json`). The body is the API's answer, unchanged.
 */
export async function GET(): Promise<Response> {
  const document = await fetchMcpClientMetadataDocument();

  if (document === undefined) return new Response(null, { status: 404 });

  return Response.json(document, {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
