import { readCallbackPath } from "./callback-route";
import type { CallbackInput } from "./completion-value";

/** The longest callback URL (path and query) the page accepts. */
const MAX_CALLBACK_URL_BYTES = 8192;

export type CallbackReading =
  | { kind: "ready"; input: CallbackInput }
  | { kind: "error" }
  | { kind: "invalid" };

/**
 * Judges one callback. The result never carries a value for a refusal, so
 * nothing downstream can echo one.
 */
export function readCallbackInput(
  pathname: string,
  search: string,
): CallbackReading {
  if (
    new TextEncoder().encode(pathname + search).length > MAX_CALLBACK_URL_BYTES
  ) {
    return { kind: "invalid" };
  }

  const path = readCallbackPath(pathname);

  if (path === undefined) return { kind: "invalid" };

  const params = new URLSearchParams(search);

  if (params.has("error")) return { kind: "error" };

  const [code, state, iss] = [
    params.getAll("code"),
    params.getAll("state"),
    params.getAll("iss"),
  ];

  if (code.length !== 1 || state.length !== 1 || iss.length > 1) {
    return { kind: "invalid" };
  }

  if (!code[0] || !state[0]) return { kind: "invalid" };

  return {
    kind: "ready",
    input: {
      code: code[0],
      state: state[0],
      ...(iss[0] !== undefined && { iss: iss[0] }),
      ...path,
    },
  };
}
