export type CallbackInput = {
  code: string;
  state: string;
  iss?: string;
  /** The issuer segment of the callback path; absent on the bare callback. */
  segment?: string;
};

/**
 * The value an operator pastes into the waiting `mcp:login` command: base64url
 * without padding of the UTF-8 JSON text of the callback's `code`, `state`,
 * `iss`, and path segment, in that order, with `iss` or the segment left out
 * when the callback had none.
 */
export function encodeCompletionValue({
  code,
  state,
  iss,
  segment,
}: CallbackInput): string {
  const json = JSON.stringify({
    code,
    state,
    ...(iss !== undefined && { iss }),
    ...(segment !== undefined && { segment }),
  });

  let binary = "";

  for (const byte of new TextEncoder().encode(json)) {
    binary += String.fromCodePoint(byte);
  }

  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
