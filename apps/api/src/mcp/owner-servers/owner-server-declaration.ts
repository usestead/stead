import type {
  OwnerServerInput,
  OwnerServerSaved,
} from '../../credential-store/mcp-grants';

/** Why Stead refuses a declaration before it stores anything. */
export type OwnerServerRefusal =
  | 'invalid_url'
  | 'invalid_header_name'
  | 'invalid_header_value'
  | 'header_value_required'
  | 'name_collision';

/** The longest header value (S7, D10): 8 KiB in UTF-8. */
const MAX_HEADER_VALUE_BYTES = 8192;

/** An HTTP field name: one RFC 9110 token. */
const FIELD_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u;

/** Visible ASCII, space, and visible Latin-1: no C0 or C1 control character (N34). */
const FIELD_VALUE = /^[\u0020-\u007e\u00a0-\u00ff]+$/u;

/** Hop-by-hop names, and the proxy and override names an intermediary trusts (S7, L18). */
const RESERVED_HEADER_NAMES = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'x-real-ip',
  'x-http-method-override',
  'x-method-override',
]);

function headerNameAllowed(name: string): boolean {
  const lower = name.toLowerCase();

  return (
    FIELD_NAME.test(name) &&
    (lower === 'authorization' || lower.startsWith('x-')) &&
    !lower.startsWith('x-forwarded-') &&
    !RESERVED_HEADER_NAMES.has(lower)
  );
}

function urlAllowed(value: string): boolean {
  const url = URL.parse(value);

  return (
    url !== null &&
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === ''
  );
}

function headerRefusal(
  input: OwnerServerInput,
): OwnerServerRefusal | undefined {
  if (input.mode !== 'header') {
    return input.header === undefined ? undefined : 'invalid_header_name';
  }

  if (input.header === undefined) return 'header_value_required';

  if (!headerNameAllowed(input.header.name)) return 'invalid_header_name';

  const { value } = input.header;

  if (
    value !== undefined &&
    (!FIELD_VALUE.test(value) ||
      Buffer.byteLength(value, 'utf8') > MAX_HEADER_VALUE_BYTES)
  ) {
    return 'invalid_header_value';
  }

  return undefined;
}

/**
 * The checks of a declaration that its fields alone decide (D9, D10): an
 * `https` URL without user information, a name no operator server has in
 * any ASCII case, and a header that follows the name rule and carries a
 * valid value. A command, an environment, or `authorizationServer` never
 * reaches here: the request body has no such field.
 */
export function declarationRefusal(
  input: OwnerServerInput,
  operatorServerIds: ReadonlyArray<string>,
): OwnerServerRefusal | undefined {
  if (!urlAllowed(input.url)) return 'invalid_url';

  const name = input.name.toLowerCase();

  if (operatorServerIds.some((id) => id.toLowerCase() === name)) {
    return 'name_collision';
  }

  return headerRefusal(input);
}

export type OwnerServerDeclarationDeps = {
  readonly operatorServerIds: () => ReadonlyArray<string>;
  /** Adds a header value to the protected values, so an echo is redacted. */
  readonly protect: (value: string) => void;
};

/**
 * Checks a declaration, stores it, and protects its header value only once
 * the store saved it: a refused or not-found request adds nothing to the
 * protected values.
 */
export async function saveDeclaration<F extends string>(
  deps: OwnerServerDeclarationDeps,
  input: OwnerServerInput,
  store: () => Promise<OwnerServerSaved | { readonly failure: F }>,
): Promise<OwnerServerSaved | { readonly failure: F | OwnerServerRefusal }> {
  const refusal = declarationRefusal(input, deps.operatorServerIds());

  if (refusal !== undefined) return { failure: refusal };

  const result = await store();

  if ('row' in result && input.header?.value !== undefined) {
    deps.protect(input.header.value);
  }

  return result;
}
