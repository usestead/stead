import { getMcpClientMetadataDocument } from "../../api/generated/mcp-oauth/mcp-oauth";
import type { McpClientMetadataDocumentResponse } from "../../api/generated/models";
import { getApiErrorStatus } from "../../api/errors";
import { createServerFetch } from "../../api/fetch";

const NOT_FOUND = 404;

/**
 * The installation's OAuth client metadata document, as the API builds it from
 * the first `WEB_ORIGIN` entry. `undefined` when the operator turned it off.
 * The web origin never builds the document itself: it has no `WEB_ORIGIN`.
 */
export async function fetchMcpClientMetadataDocument(
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<McpClientMetadataDocumentResponse | undefined> {
  try {
    return await getMcpClientMetadataDocument(
      undefined,
      createServerFetch(fetchImpl),
    );
  } catch (error) {
    if (getApiErrorStatus(error) === NOT_FOUND) return undefined;

    throw error;
  }
}
