import { InstanceConfigError } from '@workspace/config-interpolation';

import type {
  McpPrivateHost,
  RawInstanceConfig,
  SteadConfig,
} from '../stead-config';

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

/**
 * Resolves `mcpOAuth.privateHosts`: the operator's exact hosts that skip the
 * fixed refusal set of MCP address admission. No range form exists.
 */
export function resolveMcpOAuthConfig(
  raw: RawInstanceConfig | undefined,
): SteadConfig['mcpOAuth'] {
  const entries = raw?.mcpOAuth?.privateHosts ?? [];
  const seen = new Set<string>();

  const privateHosts = entries.map((entry, index) => {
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

  return { privateHosts };
}
