import { createServer, type Server } from 'node:http';
import { z } from 'zod';

import { compileToolPermissionMap } from '../tools/permissions';
import { createAddressAdmission } from './admission';
import { createApiFetch } from './api-fetch';

type Fixture = { server: Server; origin: string; paths: Array<string> };

async function listen(
  respond: (path: string) => { status: number; location?: string },
): Promise<Fixture> {
  const paths: Array<string> = [];

  const server = createServer((request, response) => {
    const path = request.url ?? '';

    paths.push(path);
    const { status, location } = respond(path);

    response.setHeader('content-type', 'application/json');

    if (location !== undefined) response.setHeader('location', location);
    response.writeHead(status);
    response.end('{"ok":true}');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const { port } = addressOf(server);

  return { server, origin: `http://127.0.0.1:${port}`, paths };
}

function addressOf(server: Server): { port: number } {
  return z.object({ port: z.number() }).parse(server.address());
}

const fixtures: Array<Fixture> = [];

afterEach(async () => {
  for (const { server } of fixtures.splice(0))
    await new Promise((resolve) => server.close(resolve));
});

async function fixture(
  respond: Parameters<typeof listen>[0],
): Promise<Fixture> {
  const created = await listen(respond);

  fixtures.push(created);

  return created;
}

function session(origin: string, reject: ReadonlyArray<string> = []) {
  const permissionPolicy = compileToolPermissionMap(
    {
      read: {
        allow: true,
        reject: reject.map((regex) => ({ field: 'path', regex })),
      },
    },
    'api-fetch-test',
  );

  return createApiFetch({
    origin,
    userAgent: 'stead/test',
    admitAddress: createAddressAdmission({ permissionPolicy }),
  });
}

describe('createApiFetch', () => {
  it('reaches its own origin', async () => {
    const api = await fixture(() => ({ status: 200 }));
    const { fetch, dispose } = session(api.origin);

    await expect(fetch(`${api.origin}/graphql`)).resolves.toMatchObject({
      body: '{"ok":true}',
    });
    dispose();
    expect(api.paths).toEqual(['/graphql']);
  });

  it('refuses an address the read policy rejects and sends nothing', async () => {
    const api = await fixture(() => ({ status: 200 }));
    const { fetch, dispose } = session(api.origin, [String.raw`^http://127\.`]);

    await expect(fetch(`${api.origin}/graphql`)).resolves.toMatchObject({
      type: 'permission_denied',
    });
    dispose();
    expect(api.paths).toEqual([]);
  });

  it('refuses a redirect off the API origin and never requests its target', async () => {
    const internal = await fixture(() => ({ status: 200 }));

    const api = await fixture(() => ({
      status: 302,
      location: `${internal.origin}/latest/meta-data`,
    }));

    const { fetch, dispose } = session(api.origin);

    await expect(fetch(`${api.origin}/graphql`)).resolves.toMatchObject({
      type: 'permission_denied',
    });
    dispose();
    expect(api.paths).toEqual(['/graphql']);
    expect(internal.paths).toEqual([]);
  });

  it('refuses a request to another origin without sending it', async () => {
    const api = await fixture(() => ({ status: 200 }));
    const other = await fixture(() => ({ status: 200 }));
    const { fetch, dispose } = session(api.origin);

    await expect(fetch(`${other.origin}/graphql`)).resolves.toMatchObject({
      type: 'permission_denied',
    });
    dispose();
    expect(other.paths).toEqual([]);
  });
});
