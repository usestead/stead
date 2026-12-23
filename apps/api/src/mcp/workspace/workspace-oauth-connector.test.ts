import { Headers, Response, type fetch as undiciFetch } from 'undici';
import { isString } from '@workspace/runtime-safety';
import { describe, expect, it, vi } from 'vitest';

import { canonicalResourceKey } from '../../credential-store/mcp-grants';
import type { McpGrantBindingRow } from '../../db/schema';
import { createGrantRepositoryFake } from '../../testing/in-memory-grant-repository';
import {
  GRANT_ISSUER,
  GRANT_RESOURCE,
  grantRing,
  grantSecret,
  seedGrant,
  seedOwnerGrant,
} from '../../testing/mcp-grant-fixtures';
import { grantStoreOver } from '../../testing/mcp-grant-store-fixture';
import { keyedDefinitionDigest } from '../oauth/definition-digest';
import type { McpOAuthOpening } from '../oauth/operator-connector';
import { workspaceEntryFacts } from '../owner-logins/owner-binding';
import { createWorkspaceConnector } from './workspace-oauth-connector';

const REFUSED = 'Address admission refused';
const OWNER = 'owner-a';
const OTHER = 'owner-b';
const TARGET = { machine: 'devl', rootPath: '/srv/work' };
const TOKEN = grantSecret().accessToken;
const PUBLIC = [{ address: '93.184.216.34', family: 4 as const }];
const LOOPBACK = [{ address: '127.0.0.1', family: 4 as const }];
const PRIVATE = [{ address: '10.0.0.5', family: 4 as const }];

type Transport = typeof undiciFetch;

type Sent = { url: string; method: string; auth: string | null };

function json(body: Readonly<Record<string, string | ReadonlyArray<string>>>) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/** A recording network: the resource and authorization metadata, and a 200 for every MCP request. */
function network(
  resource: string,
  issuer: string,
  statuses: ReadonlyArray<number> = [200],
) {
  const sent: Array<Sent> = [];
  let answered = 0;

  const transport = vi.fn<Transport>((input, init) => {
    const url = isString(input)
      ? input
      : 'url' in input
        ? input.url
        : input.href;

    sent.push({
      url,
      method: init?.method ?? 'GET',
      auth: new Headers(init?.headers).get('authorization'),
    });

    if (url.includes('oauth-protected-resource')) {
      return Promise.resolve(
        json({ resource, authorization_servers: [issuer] }),
      );
    }

    if (
      url.includes('oauth-authorization-server') ||
      url.includes('openid-configuration')
    ) {
      return Promise.resolve(
        json({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
        }),
      );
    }

    const status = statuses[Math.min(answered, statuses.length - 1)] ?? 200;
    answered += 1;

    return Promise.resolve(new Response('{}', { status }));
  });

  return { sent, transport };
}

function bindingRow(
  overrides: Partial<McpGrantBindingRow> & {
    url?: string;
    scope?: string;
  } = {},
): McpGrantBindingRow {
  const { url = GRANT_RESOURCE, scope, ...row } = overrides;

  const digest = keyedDefinitionDigest(
    grantRing,
    workspaceEntryFacts('docs', {
      url,
      ...(scope !== undefined && { scope }),
    }),
  );

  return {
    id: crypto.randomUUID(),
    ownerUserId: OWNER,
    ...TARGET,
    serverName: 'docs',
    resource: canonicalResourceKey(GRANT_RESOURCE),
    issuer: GRANT_ISSUER,
    definitionDigest: digest.digest,
    digestKeyId: digest.keyId,
    createdAt: new Date(),
    ...row,
  };
}

type SetupOptions = {
  url?: string;
  issuer?: string;
  addresses?: Readonly<Record<string, typeof PUBLIC>>;
  privateHosts?: ReadonlyArray<{ host: string; port?: number }>;
  /** The status of each MCP request in turn; the last one repeats. */
  statuses?: ReadonlyArray<number>;
  /** The token endpoint of a refresh. */
  refresh?: Parameters<typeof grantStoreOver>[1];
  bindings?: Array<McpGrantBindingRow>;
};

function setup(options: SetupOptions = {}) {
  const url = options.url ?? GRANT_RESOURCE;
  const issuer = options.issuer ?? GRANT_ISSUER;
  const repository = createGrantRepositoryFake();
  const bindings = options.bindings ?? [];
  const operatorIds: Array<string> = [];
  const attempt = { active: true };
  const net = network(url, issuer, options.statuses);

  const store = (holder: string) =>
    grantStoreOver(
      repository,
      options.refresh ??
        (() => Promise.reject(new Error('no refresh expected'))),
      { holder },
    ).store;

  const ofEntry = vi.fn(
    (owner: string, target: typeof TARGET, serverName: string) =>
      Promise.resolve(
        bindings.filter(
          (row) =>
            row.ownerUserId === owner &&
            row.machine === target.machine &&
            row.rootPath === target.rootPath &&
            row.serverName === serverName,
        ),
      ),
  );

  const connector = createWorkspaceConnector(
    {
      ring: grantRing,
      access: store,
      bindings: { ofEntry },
      operatorServerIds: () => operatorIds,
      privateHosts: options.privateHosts ?? [],
      resolve: (host) => Promise.resolve(options.addresses?.[host] ?? PUBLIC),
      protectedValues: () => [],
      fetch: net.transport,
    },
    { ownerUserId: OWNER, target: TARGET, inAttempt: () => attempt.active },
  );

  const server = { serverId: 'docs', url, oauth: {} };

  return {
    repository,
    bindings,
    operatorIds,
    attempt,
    connector,
    server,
    ...net,
  };
}

function connected(opening: McpOAuthOpening) {
  if (opening.kind !== 'connection') throw new Error('expected a connection');

  return opening;
}

const tokenRequests = (sent: ReadonlyArray<Sent>) =>
  sent.filter(({ auth }) => auth !== null);

describe('createWorkspaceConnector', () => {
  it('The hub connects with the grant: a binding of this root and digest applies', async () => {
    const { repository, bindings, connector, server, sent } = setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(bindingRow());

    const opening = connected(await connector.open(server));
    const response = await opening.fetch(GRANT_RESOURCE, { method: 'POST' });

    expect(response.status).toBe(200);
    expect(tokenRequests(sent)).toEqual([
      { url: GRANT_RESOURCE, method: 'POST', auth: `Bearer ${TOKEN}` },
    ]);
  });

  it('A cloned repository names a granted server: no binding is auth and no request carries the token', async () => {
    const { repository, connector, server, sent } = setup();
    await seedOwnerGrant(repository, OWNER);

    await expect(connector.open(server)).resolves.toMatchObject({
      kind: 'auth',
      login: { issuer: GRANT_ISSUER, action: 'confirm' },
    });
    expect(tokenRequests(sent)).toEqual([]);
  });

  it('A binding for root X does not apply to root Y', async () => {
    const { repository, bindings, connector, server } = setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(bindingRow({ rootPath: '/srv/other' }));

    await expect(connector.open(server)).resolves.toMatchObject({
      kind: 'auth',
    });
  });

  it('A changed digest voids the binding', async () => {
    const { repository, bindings, connector, server } = setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(bindingRow({ url: 'https://mcp.example/other' }));

    await expect(connector.open(server)).resolves.toMatchObject({
      kind: 'auth',
    });
  });

  it('A binding under another issuer does not apply', async () => {
    const { repository, bindings, connector, server } = setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(bindingRow({ issuer: 'https://other.example' }));

    await expect(connector.open(server)).resolves.toMatchObject({
      kind: 'auth',
    });
  });

  it('A missing owner grant does not fall back to the installation grant', async () => {
    const { repository, bindings, connector, server, sent } = setup();
    await seedGrant(repository);
    bindings.push(bindingRow());

    await expect(connector.open(server)).resolves.toMatchObject({
      kind: 'auth',
      login: { issuer: GRANT_ISSUER, action: 'connect' },
    });
    expect(tokenRequests(sent)).toEqual([]);
  });

  it('The grant of another owner is never used', async () => {
    const { repository, bindings, connector, server, sent } = setup();
    await seedOwnerGrant(repository, OTHER);
    bindings.push(bindingRow());

    await expect(connector.open(server)).resolves.toMatchObject({
      kind: 'auth',
    });
    expect(tokenRequests(sent)).toEqual([]);
  });

  it('An entry named like an operator server gets no token, also when the operator adds it later', async () => {
    const { repository, bindings, operatorIds, connector, server, sent } =
      setup();

    await seedOwnerGrant(repository, OWNER);
    bindings.push(bindingRow());

    const opening = connected(await connector.open(server));
    operatorIds.push('DOCS');

    await expect(
      opening.fetch(GRANT_RESOURCE, { method: 'POST' }),
    ).rejects.toThrow('not available');
    expect(tokenRequests(sent)).toEqual([]);
    expect(opening.lostAccess()).toBe(true);
    // An entry named like an operator server gets no card.
    expect(opening.lostLogin?.()).toBeUndefined();

    await expect(connector.open(server)).resolves.toMatchObject({
      kind: 'auth',
    });
  });

  it('A disconnected binding stops the next request and needs a new confirmation', async () => {
    const { repository, bindings, connector, server, sent } = setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(bindingRow());

    const opening = connected(await connector.open(server));
    await opening.fetch(GRANT_RESOURCE, { method: 'POST' });
    bindings.length = 0;

    await expect(
      opening.fetch(GRANT_RESOURCE, { method: 'POST' }),
    ).rejects.toThrow('not available');
    expect(tokenRequests(sent)).toHaveLength(1);
    expect(opening.lostAccess()).toBe(true);
    // The grant is still usable: the owner confirms again.
    expect(opening.lostLogin?.()).toEqual({
      issuer: GRANT_ISSUER,
      action: 'confirm',
    });
    expect(opening.authFingerprint()).not.toBe(opening.fingerprint);
    expect(opening.authFingerprint()).toBe(
      await connector.fingerprint(GRANT_RESOURCE, server),
    );
  });

  it('An access check finds a disconnected grant with no request', async () => {
    const { repository, bindings, connector, server, sent } = setup();
    const grant = await seedOwnerGrant(repository, OWNER);
    bindings.push(bindingRow());

    const opening = connected(await connector.open(server));
    await opening.checkAccess?.();
    expect(opening.lostAccess()).toBe(false);

    const before = sent.length;
    repository.rows.delete(grant.id);
    await opening.checkAccess?.();

    expect(opening.lostAccess()).toBe(true);
    expect(opening.lostLogin?.()).toEqual({
      issuer: GRANT_ISSUER,
      action: 'connect',
    });
    // The record is what the store holds now, so only a new login is a change.
    expect(opening.authFingerprint()).toBe(
      await connector.fingerprint(GRANT_RESOURCE, server),
    );
    expect(sent).toHaveLength(before);
  });

  it('A login that lands during an access check is still a change', async () => {
    const { repository, bindings, connector, server } = setup();
    const grant = await seedOwnerGrant(repository, OWNER);
    bindings.push(bindingRow());

    const opening = connected(await connector.open(server));
    repository.rows.delete(grant.id);
    vi.spyOn(repository, 'listResourceGrants').mockImplementationOnce(
      async () => {
        await seedOwnerGrant(repository, OWNER);

        return [];
      },
    );
    await opening.checkAccess?.();

    expect(opening.authFingerprint()).not.toBe(
      await connector.fingerprint(GRANT_RESOURCE, server),
    );
  });

  it('An access check finds a disconnected binding with no request', async () => {
    const { repository, bindings, connector, server, sent } = setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(bindingRow());

    const opening = connected(await connector.open(server));
    const before = sent.length;
    bindings.length = 0;

    await expect(opening.checkAccess?.()).rejects.toThrow('not available');
    expect(opening.lostLogin?.()).toMatchObject({ action: 'confirm' });
    expect(sent).toHaveLength(before);
  });

  it('A confirmation reconnects the server: a new binding changes the fingerprint', async () => {
    const { repository, bindings, connector, server } = setup();
    await seedOwnerGrant(repository, OWNER);

    const before = await connector.open(server);
    expect(before.kind).toBe('auth');
    await expect(connector.fingerprint(GRANT_RESOURCE, server)).resolves.toBe(
      before.fingerprint,
    );

    bindings.push(bindingRow());

    await expect(
      connector.fingerprint(GRANT_RESOURCE, server),
    ).resolves.not.toBe(before.fingerprint);
  });

  it('A binding of an entry with a scope applies only to that scope', async () => {
    const { repository, bindings, connector, sent } = setup();
    await seedOwnerGrant(repository, OWNER);

    const scoped = {
      serverId: 'docs',
      url: GRANT_RESOURCE,
      oauth: { scope: 'read' },
    };

    bindings.push(bindingRow());
    await expect(connector.open(scoped)).resolves.toMatchObject({
      kind: 'auth',
    });

    bindings.push(bindingRow({ scope: 'read' }));
    const opening = connected(await connector.open(scoped));
    await opening.fetch(GRANT_RESOURCE, { method: 'POST' });

    expect(tokenRequests(sent)).toHaveLength(1);
  });

  it('A binding of another resource does not apply', async () => {
    const { repository, bindings, connector, server } = setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(
      bindingRow({
        resource: canonicalResourceKey('https://other.example/mcp'),
      }),
    );

    await expect(connector.open(server)).resolves.toMatchObject({
      kind: 'auth',
    });
  });

  it('An unrelated operator server leaves the entry connected', async () => {
    const { repository, bindings, operatorIds, connector, server } = setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(bindingRow());
    operatorIds.push('other');

    const opening = connected(await connector.open(server));

    expect(opening.lostAccess()).toBe(false);
    await expect(
      opening.fetch(GRANT_RESOURCE, { method: 'POST' }),
    ).resolves.toMatchObject({ status: 200 });
  });

  it('records the grants and the bindings of the entry as one fingerprint', async () => {
    const { repository, bindings, connector, server } = setup();
    const grant = await seedOwnerGrant(repository, OWNER);
    const row = bindingRow();
    bindings.push(row);

    await expect(connector.fingerprint(GRANT_RESOURCE, server)).resolves.toBe(
      `${grant.id}:1|${row.id}`,
    );
  });

  it('A rejected grant is lost access, and its own needs_login write is no change', async () => {
    const { repository, bindings, connector, server } = setup({
      statuses: [401],
    });

    const secret = grantSecret();
    const { refreshToken: _none, ...withoutRefresh } = secret;
    await seedOwnerGrant(repository, OWNER, withoutRefresh);
    bindings.push(bindingRow());

    const opening = connected(await connector.open(server));

    await expect(
      opening.fetch(GRANT_RESOURCE, { method: 'POST' }),
    ).rejects.toThrow('not available');
    expect(opening.lostAccess()).toBe(true);
    expect(opening.lostLogin?.()).toEqual({
      issuer: GRANT_ISSUER,
      action: 'connect',
    });
    expect(opening.authFingerprint()).toBe(
      await connector.fingerprint(GRANT_RESOURCE, server),
    );
  });

  it('A binding disconnected during a recovery stops the request that recovery sends again', async () => {
    const bindings: Array<McpGrantBindingRow> = [bindingRow()];

    const refresh = vi.fn(() => {
      // The owner disconnects the binding while the token is refreshed.
      bindings.length = 0;

      return Promise.resolve(
        new Response(
          JSON.stringify({
            access_token: 'access-token-RECOVEREDRECOVERED',
            token_type: 'Bearer',
            expires_in: 3600,
            refresh_token: 'refresh-token-RECOVEREDRECOVER',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    });

    const { repository, connector, server, sent } = setup({
      statuses: [401, 200],
      refresh,
      bindings,
    });

    await seedOwnerGrant(repository, OWNER);

    const opening = connected(await connector.open(server));

    await expect(
      opening.fetch(GRANT_RESOURCE, { method: 'POST', body: '{}' }),
    ).rejects.toThrow('not available');
    expect(refresh).toHaveBeenCalledTimes(1);
    // Only the rejected request carried a token; the recovered one never left.
    expect(tokenRequests(sent)).toEqual([
      { url: GRANT_RESOURCE, method: 'POST', auth: `Bearer ${TOKEN}` },
    ]);
  });

  it('A disposed connection sends nothing more', async () => {
    const { repository, bindings, connector, server, sent } = setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(bindingRow());

    const opening = connected(await connector.open(server));
    const before = sent.length;
    opening.dispose();

    await expect(
      opening.fetch(GRANT_RESOURCE, { method: 'POST' }),
    ).rejects.toThrow('before it was sent');
    expect(sent.length).toBe(before);
  });

  it('Outside an attempt nothing connects', async () => {
    const { repository, bindings, attempt, connector, server, sent } = setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(bindingRow());
    attempt.active = false;

    await expect(connector.open(server)).rejects.toThrow('not available');
    expect(sent).toEqual([]);
  });

  it('The SSE re-GET outside a Run sends no token, and the close carries none', async () => {
    const { repository, bindings, attempt, connector, server, sent } = setup();
    await seedOwnerGrant(repository, OWNER);
    bindings.push(bindingRow());

    const opening = connected(await connector.open(server));
    const before = sent.length;
    attempt.active = false;

    await expect(
      opening.fetch(GRANT_RESOURCE, {
        method: 'GET',
        headers: { authorization: 'Bearer forged' },
      }),
    ).rejects.toThrow('not available');
    expect(sent.length).toBe(before);

    await opening.fetch(GRANT_RESOURCE, {
      method: 'DELETE',
      headers: { authorization: 'Bearer forged', 'mcp-session-id': 's1' },
    });
    expect(sent.slice(before)).toEqual([
      { url: GRANT_RESOURCE, method: 'DELETE', auth: null },
    ]);
  });
});

describe('createWorkspaceConnector address admission (T2)', () => {
  it('A Workspace names a loopback server: it is refused and nothing is sent there', async () => {
    const url = 'https://127.0.0.1:8080/mcp';
    const { connector, sent } = setup({ url });

    await expect(
      connector.open({ serverId: 'docs', url, oauth: {} }),
    ).rejects.toThrow(REFUSED);
    expect(sent).toEqual([]);
  });

  it('A Workspace entry whose host resolves to loopback is refused', async () => {
    const { connector, server, sent } = setup({
      addresses: { 'mcp.example': LOOPBACK },
    });

    await expect(connector.open(server)).rejects.toThrow(REFUSED);
    expect(sent).toEqual([]);
  });

  it('A listed private host is not a Workspace MCP server', async () => {
    const url = 'https://intranet.lan:8443/mcp';

    const { connector, sent } = setup({
      url,
      addresses: { 'intranet.lan': PRIVATE },
      privateHosts: [{ host: 'intranet.lan', port: 8443 }],
    });

    await expect(
      connector.open({ serverId: 'docs', url, oauth: {} }),
    ).rejects.toThrow(REFUSED);
    expect(sent.filter((request) => request.url.includes('intranet'))).toEqual(
      [],
    );
  });

  it('A listed private authorization server works for a Workspace entry', async () => {
    const issuer = 'https://keycloak.lan:8443';

    const { repository, connector, server, sent } = setup({
      issuer,
      addresses: { 'keycloak.lan': PRIVATE },
      privateHosts: [{ host: 'keycloak.lan', port: 8443 }],
    });

    await seedOwnerGrant(
      repository,
      OWNER,
      grantSecret({ issuer, tokenEndpoint: `${issuer}/token` }),
    );

    await expect(connector.open(server)).resolves.toMatchObject({
      kind: 'auth',
    });
    expect(sent.some((request) => request.url.startsWith(issuer))).toBe(true);
  });

  it('Metadata that names an unlisted private authorization server is refused', async () => {
    const issuer = 'https://keycloak.lan:8443';

    const { connector, server, sent } = setup({
      issuer,
      addresses: { 'keycloak.lan': PRIVATE },
      privateHosts: [{ host: 'other.lan' }],
    });

    await expect(connector.open(server)).rejects.toThrow(REFUSED);
    expect(sent.some((request) => request.url.startsWith(issuer))).toBe(false);
  });
});
