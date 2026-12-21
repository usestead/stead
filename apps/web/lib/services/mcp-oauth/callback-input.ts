import { readCallbackPath } from "./callback-route";
import type { CallbackInput } from "./completion-value";
import { isOwnerState } from "./owner-completion";

/** The longest callback URL (path and query) the page accepts. */
const MAX_CALLBACK_URL_BYTES = 8192;

export type CallbackReading =
  | { kind: "ready"; input: CallbackInput }
  /** `owner` tells an owner login (`o.` state) apart, for its recovery hint. */
  | { kind: "error"; owner: boolean }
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

  const [code, state, iss] = [
    params.getAll("code"),
    params.getAll("state"),
    params.getAll("iss"),
  ];

  if (params.has("error")) {
    return {
      kind: "error",
      owner: state.length === 1 && isOwnerState(state[0] ?? ""),
    };
  }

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
