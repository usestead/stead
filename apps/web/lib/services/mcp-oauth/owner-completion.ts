import { createOptionalAuthFetch } from "@/lib/api/fetch";
import { completeOwnerMcpLogin } from "@/lib/api/generated/mcp-oauth/mcp-oauth";

import type { CallbackInput } from "./completion-value";

/** The `state` of an owner login starts with `o.`: only that one goes to the API. */
export function isOwnerState(state: string): boolean {
  return state.startsWith("o.");
}

export type OwnerCompletion =
  | { kind: "connected"; serverName: string; chatId: string | null }
  | { kind: "failed" };

/**
 * Sends the callback of an owner login to the API, which completes it under
 * the session of the browser. A missing session, a login the API does not
 * find, and any other failure all end as `failed`: the page never shows the
 * `code` or a completion value for an owner login.
 */
export async function completeOwnerLogin(
  input: CallbackInput,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<OwnerCompletion> {
  try {
    const result = await completeOwnerMcpLogin(
      {
        code: input.code,
        state: input.state,
        ...(input.iss !== undefined && { iss: input.iss }),
        ...(input.segment !== undefined && { segment: input.segment }),
      },
      { cache: "no-store" },
      createOptionalAuthFetch(fetchImpl),
    );

    return {
      kind: "connected",
      serverName: result.serverName,
      chatId: result.chatId,
    };
  } catch {
    return { kind: "failed" };
  }
}
