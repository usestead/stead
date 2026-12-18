export type CallbackInput = { code: string; state: string; iss?: string };

/**
 * The value an operator pastes into the waiting `mcp:login` command: base64url
 * without padding of the UTF-8 JSON text of the callback's `code`, `state` and
 * `iss`, in that order, with `iss` left out when the callback had none.
 */
export function encodeCompletionValue({
  code,
  state,
  iss,
}: CallbackInput): string {
  const json = JSON.stringify(
    iss === undefined ? { code, state } : { code, state, iss },
  );

  let binary = "";

  for (const byte of new TextEncoder().encode(json)) {
    binary += String.fromCodePoint(byte);
  }

  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
