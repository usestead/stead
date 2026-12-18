import {
  InstanceConfigError,
  WHOLE_VALUE_TOKEN_PATTERN,
} from '@workspace/config-interpolation';
import { isString } from '@workspace/runtime-safety';

import { canonicalIssuerKey } from '../../credential-store/mcp-grant-key';
import type {
  McpOAuthClient,
  McpPrivateHost,
  RawInstanceConfig,
  RawMcpOAuthClient,
  SteadConfig,
} from '../stead-config';
import {
  type LoaderContext,
  requireByteExactString,
  resolveInterpolatedString,
  resolveInterpolatedWithSubstitutions,
} from './primitives';

const MAX_PORT = 65_535;

/**
 * `host`, `host:port`, `[v6]`, or `[v6]:port`. A host name holds letters,
 * digits, `.`, `-`, and non-ASCII characters: no scheme, path, userinfo,
 * `%`, or `\`.
 */
const ENTRY_PATTERN =
  /^(?:\[(?<v6>[\da-fA-F:.]+)\]|(?<name>[\dA-Za-z.\-\u{80}-\u{10FFFF}]+))(?::(?<port>\d{1,5}))?$/u;

/** One exact host name or IP literal, with an optional port. */
function parsePrivateHost(entry: string): McpPrivateHost | undefined {
  const groups = ENTRY_PATTERN.exec(entry)?.groups;
  const literal = groups?.v6 === undefined ? groups?.name : `[${groups.v6}]`;

  if (groups === undefined || literal === undefined) return undefined;

  const port = groups.port === undefined ? undefined : Number(groups.port);

  if (port !== undefined && (port < 1 || port > MAX_PORT)) return undefined;

  const url = URL.parse(`https://${literal}`);

  if (url === null || url.hostname === '') return undefined;

  const host = url.hostname.replaceAll(/^\[|\]$/gu, '');

  return port === undefined ? { host } : { host, port };
}

function resolvePrivateHosts(
  entries: ReadonlyArray<string>,
): ReadonlyArray<McpPrivateHost> {
  const seen = new Set<string>();

  return entries.map((entry, index) => {
    const parsed = parsePrivateHost(entry);

    if (parsed === undefined) {
      throw new InstanceConfigError(
        `mcpOAuth.privateHosts[${index}]: must be an exact host name or IP literal with an optional port`,
      );
    }

    const key = `${parsed.host}:${parsed.port ?? ''}`;

    if (seen.has(key)) {
      throw new InstanceConfigError(
        `mcpOAuth.privateHosts[${index}]: duplicate entry`,
      );
    }

    seen.add(key);

    return parsed;
  });
}

function assertHttpsUrl(path: string, value: string): void {
  const url = URL.parse(value);

  if (
    url === null ||
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.hash !== ''
  ) {
    throw new InstanceConfigError(
      `${path}: must be an https URL without userinfo or a fragment`,
    );
  }
}

function resolveClientSecret(
  path: string,
  token: string,
  { env, credentials }: LoaderContext,
): string {
  if (!WHOLE_VALUE_TOKEN_PATTERN.test(token)) {
    throw new InstanceConfigError(
      `${path}: must be a whole-value {env:}/{path:} token`,
    );
  }

  const result = resolveInterpolatedWithSubstitutions(token, path, env);
  const resolved = result.value.trim();

  if (resolved === '') {
    throw new InstanceConfigError(`${path}: must resolve to a nonblank string`);
  }

  credentials.addSecret(result);

  return resolved;
}

/**
 * The issuer, client id, and redirect URI are public identifiers: they resolve
 * and validate, and are never added to the protected values.
 */
function resolveIdentifiers(
  entry: RawMcpOAuthClient,
  path: string,
  env: NodeJS.ProcessEnv,
): Pick<McpOAuthClient, 'issuer' | 'clientId' | 'redirectUri'> {
  const issuer = requireByteExactString(`${path}.issuer`, entry.issuer, env);

  assertHttpsUrl(`${path}.issuer`, issuer);

  const clientId = requireByteExactString(
    `${path}.clientId`,
    entry.clientId,
    env,
  );

  if (entry.redirectUri === undefined) {
    return { issuer, clientId };
  }

  const redirectUri = requireByteExactString(
    `${path}.redirectUri`,
    entry.redirectUri,
    env,
  );

  assertHttpsOrLoopbackUrl(`${path}.redirectUri`, redirectUri);

  return { issuer, clientId, redirectUri };
}

function resolveClient(
  entry: RawMcpOAuthClient,
  index: number,
  context: LoaderContext,
): McpOAuthClient {
  const path = `mcpOAuth.clients[${index}]`;

  const { issuer, clientId, redirectUri } = resolveIdentifiers(
    entry,
    path,
    context.env,
  );

  const clientSecret =
    entry.clientSecret === undefined
      ? undefined
      : resolveClientSecret(
          `${path}.clientSecret`,
          entry.clientSecret,
          context,
        );

  const tokenEndpointAuthMethod =
    entry.tokenEndpointAuthMethod ??
    (clientSecret === undefined ? 'none' : 'client_secret_basic');

  if ((tokenEndpointAuthMethod === 'none') !== (clientSecret === undefined)) {
    throw new InstanceConfigError(
      `${path}: clientSecret is required unless tokenEndpointAuthMethod is none, and is refused with it`,
    );
  }

  return {
    issuer,
    clientId,
    ...(clientSecret !== undefined && { clientSecret }),
    tokenEndpointAuthMethod,
    ...(redirectUri !== undefined && { redirectUri }),
  };
}

/** The redirect URI of a loopback `WEB_ORIGIN` can use `http`. */
function assertHttpsOrLoopbackUrl(path: string, value: string): void {
  const url = URL.parse(value);

  const loopback =
    url?.hostname === 'localhost' ||
    url?.hostname === '127.0.0.1' ||
    url?.hostname === '[::1]';

  if (
    url === null ||
    (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
    url.username !== '' ||
    url.password !== '' ||
    url.hash !== ''
  ) {
    throw new InstanceConfigError(
      `${path}: must be an https URL (or http on loopback) without userinfo or a fragment`,
    );
  }
}

function resolveClientMetadataDocument(
  raw: boolean | string | undefined,
  env: NodeJS.ProcessEnv,
): boolean {
  if (raw === undefined) return true;

  if (!isString(raw)) return raw;

  const path = 'mcpOAuth.clientMetadataDocument';
  const resolved = resolveInterpolatedString(raw, path, env).trim();

  if (resolved !== 'true' && resolved !== 'false') {
    throw new InstanceConfigError(`${path}: must resolve to true or false`);
  }

  return resolved === 'true';
}

function resolveClients(
  entries: ReadonlyArray<RawMcpOAuthClient>,
  context: LoaderContext,
): ReadonlyArray<McpOAuthClient> {
  const seen = new Set<string>();

  return entries.map((entry, index) => {
    const client = resolveClient(entry, index, context);
    const key = canonicalIssuerKey(client.issuer);

    if (seen.has(key)) {
      throw new InstanceConfigError(
        `mcpOAuth.clients[${index}]: a client for this issuer is already listed`,
      );
    }

    seen.add(key);

    return client;
  });
}

/**
 * Resolves `mcpOAuth`: the operator's exact private hosts that skip the fixed
 * refusal set of MCP address admission (no range form exists), the client
 * metadata document switch, and the clients the operator registered by hand.
 */
export function resolveMcpOAuthConfig(
  raw: RawInstanceConfig | undefined,
  context: LoaderContext,
): SteadConfig['mcpOAuth'] {
  return {
    privateHosts: resolvePrivateHosts(raw?.mcpOAuth?.privateHosts ?? []),
    clientMetadataDocument: resolveClientMetadataDocument(
      raw?.mcpOAuth?.clientMetadataDocument,
      context.env,
    ),
    clients: resolveClients(raw?.mcpOAuth?.clients ?? [], context),
  };
}
