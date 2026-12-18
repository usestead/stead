import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { z } from 'zod';

import { parseCredentialKeys } from '../credential-keys';
import { McpGrants } from './mcp-grants';
import type { McpGrantSecret } from './credential-cipher';
import { StoredCredentialRepository } from './stored-credential.repository';

const ring = parseCredentialKeys([Buffer.alloc(32, 9).toString('base64')]);

const grant: McpGrantSecret = {
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  tokenType: 'Bearer',
  resource: 'https://grants.test/mcp',
  issuer: 'https://auth.grants.test',
  tokenEndpoint: 'https://auth.grants.test/token',
  clientId: 'client-1',
  tokenEndpointAuthMethod: 'none',
};

describe('McpGrants against the stored_credentials table', () => {
  let sql: ReturnType<typeof postgres>;
  let repository: StoredCredentialRepository;
  let grants: McpGrants;

  beforeAll(() => {
    sql = postgres(z.string().min(1).parse(process.env.POSTGRES_URL), {
      max: 4,
    });

    repository = new StoredCredentialRepository(drizzle({ client: sql }));
    grants = new McpGrants(repository, ring);
  });

  afterEach(async () => {
    await sql.begin(async (tx) => {
      await tx`select set_config('app.credential_system', '1', true)`;
      await tx`delete from stored_credentials where service = 'mcp'`;
    });
  });

  afterAll(async () => {
    await sql.end();
  });

  it('inserts a grant at generation 1 and finds it by the canonical resource and the exact issuer', async () => {
    await grants.save(grant, null);

    const row = await repository.findInstallationGrant({
      resource: 'https://grants.test/mcp',
      issuer: 'https://auth.grants.test',
    });

    expect(row).toMatchObject({
      service: 'mcp',
      kind: 'oauth',
      ownerUserId: null,
      name: null,
      grantGeneration: 1,
      status: 'active',
    });
  });

  it('A login updates the existing row, changes the generation, and reactivates it', async () => {
    await grants.save(grant, null);
    const first = await grants.summary(grant);

    if (first === undefined) throw new Error('no grant');

    await repository.markNeedsLogin({
      id: first.id,
      expectedVersion: first.version,
    });
    await grants.save(
      { ...grant, accessToken: 'access-2' },
      new Date('2030-01-01'),
    );

    const row = await repository.findInstallationGrant({
      resource: 'https://grants.test/mcp',
      issuer: 'https://auth.grants.test',
    });

    expect(row).toMatchObject({
      id: first.id,
      status: 'active',
      grantGeneration: 2,
      expiresAt: new Date('2030-01-01'),
    });

    expect(row?.version).toBe(first.version + 2);
    expect(await grants.list()).toHaveLength(1);
  });

  it('two concurrent first logins leave one row', async () => {
    const results = await Promise.all([
      grants.save(grant, null),
      grants.save({ ...grant, accessToken: 'access-2' }, null),
    ]);

    expect(results.every((result) => result !== undefined)).toBe(true);
    expect(await grants.list()).toHaveLength(1);
  });

  it('deletes at the version it read and returns the grant to revoke', async () => {
    await grants.save(grant, null);

    expect(await grants.remove(grant)).toEqual({ deleted: true, grant });
    expect(await grants.summary(grant)).toBeUndefined();
  });

  it('a grant is not listed by status of the named credentials', async () => {
    await grants.save(grant, null);

    expect(await repository.listInstallation()).toEqual([]);
  });
});
