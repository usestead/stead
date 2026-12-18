import { isString } from '@workspace/runtime-safety';

import { DEFAULT_CREDENTIAL_REFRESH_OPTIONS } from '../credential-store/credential-refresh-options';
import {
  McpGrantStore,
  type McpGrantStoreRepository,
} from '../credential-store/mcp-grant-store';
import type { McpFetchFunction } from '../mcp/egress/mcp-fetch';
import { McpGrantAccess } from '../mcp/oauth/grant-access';
import { McpRefreshFetches } from '../mcp/oauth/refresh-fetches';
import { grantRing } from './mcp-grant-fixtures';

/** The refresh fetches of a test: every host resolves to a public address, and `send` is the network. */
function publicFetches(send: McpFetchFunction) {
  return new McpRefreshFetches({
    privateHosts: [],
    resolve: () => Promise.resolve([{ address: '93.184.216.34', family: 4 }]),
    deadlineMs: 45_000,
    fetch: (input, init) =>
      send(
        isString(input) ? input : 'href' in input ? input.href : input.url,
        init,
      ),
  });
}

/**
 * A grant access over `repository`, whose refreshes go through `send`: the
 * store reads and writes the rows, and the fetches are the access's own.
 */
export function grantAccessOver(
  repository: McpGrantStoreRepository & { readonly clock?: number },
  send: McpFetchFunction,
  options: {
    readonly ring?: typeof grantRing;
    readonly protect?: (value: string) => void;
    /** How long a refresh waits for a peer's lease. */
    readonly waitMs?: number;
  } = {},
) {
  const protect = options.protect ?? (() => undefined);

  const now = () =>
    repository.clock === undefined ? Date.now() : repository.clock;

  const store = new McpGrantStore({
    repository,
    ring: options.ring ?? grantRing,
    options: {
      ...DEFAULT_CREDENTIAL_REFRESH_OPTIONS,
      waitMs: options.waitMs ?? 40,
      pollMs: 2,
    },
    protect,
    now,
  });

  const fetches = publicFetches(send);

  const access = new McpGrantAccess({
    store,
    fetches,
    client: () =>
      Promise.resolve({
        clientId: 'client-1',
        tokenEndpointAuthMethod: 'none',
      }),
    protect,
    now,
  });

  return { access, fetches };
}
