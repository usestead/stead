/** RFC 6749 section 3.3: space-delimited tokens of printable ASCII except `"` and `\`. */
const SCOPE_SYNTAX =
  /^[\x21\x23-\x5B\x5D-\x7E]+(?: [\x21\x23-\x5B\x5D-\x7E]+)*$/u;

const SCOPE_LIMIT = 1024;

/** A scope from a server challenge, or `undefined` when it breaks the syntax or the size limit. */
export function validChallengeScope(
  value: string | undefined,
): string | undefined {
  return value !== undefined &&
    value.length <= SCOPE_LIMIT &&
    SCOPE_SYNTAX.test(value)
    ? value
    : undefined;
}

/** The tokens of both scopes, the first scope's order first, each once. */
export function unionScope(
  first: string | undefined,
  second: string | undefined,
): string | undefined {
  const tokens = new Set(
    [first, second].flatMap((scope) => scope?.split(' ') ?? []),
  );

  return tokens.size === 0 ? undefined : [...tokens].join(' ');
}
