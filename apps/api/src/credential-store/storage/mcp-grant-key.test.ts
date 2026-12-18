import { canonicalGrantKey } from './mcp-grant-key';

describe('canonicalGrantKey', () => {
  it.each([
    [
      'drops one trailing slash',
      'https://a.example/mcp/',
      'https://a.example/mcp',
    ],
    ['keeps a root path', 'https://a.example', 'https://a.example/'],
    ['keeps a lone slash', 'https://a.example/', 'https://a.example/'],
    [
      'drops the default https port',
      'https://a.example:443/mcp',
      'https://a.example/mcp',
    ],
    [
      'drops the default http port',
      'http://a.example:80/mcp',
      'http://a.example/mcp',
    ],
    [
      'keeps another port',
      'https://a.example:8443/mcp',
      'https://a.example:8443/mcp',
    ],
    [
      'lowercases scheme and host',
      'HTTPS://A.Example/Mcp',
      'https://a.example/Mcp',
    ],
    [
      'drops the fragment',
      'https://a.example/mcp#frag',
      'https://a.example/mcp',
    ],
    [
      'keeps the query',
      'https://a.example/mcp?tenant=1',
      'https://a.example/mcp?tenant=1',
    ],
    [
      'drops a slash before the query',
      'https://a.example/mcp/?tenant=1',
      'https://a.example/mcp?tenant=1',
    ],
    [
      'drops only one trailing slash',
      'https://a.example/mcp//',
      'https://a.example/mcp/',
    ],
    ['keeps an IPv6 host', 'https://[::1]:443/mcp/', 'https://[::1]/mcp'],
  ])('%s', (_name, resource, expected) => {
    expect(canonicalGrantKey({ resource, issuer: resource })).toStrictEqual({
      resource: expected,
      issuer: resource,
    });
  });

  it('Two spellings are one key (credential-store)', () => {
    const first = canonicalGrantKey({
      resource: 'https://Example.com:443/mcp/',
      issuer: 'https://auth.example',
    });

    const second = canonicalGrantKey({
      resource: 'https://example.com/mcp',
      issuer: 'https://auth.example',
    });

    expect(first).toStrictEqual(second);
  });

  it('Two resource spellings are one key (mcp-oauth)', () => {
    expect(
      canonicalGrantKey({
        resource: 'https://Example.com:443/mcp/',
        issuer: 'https://auth.example/tenant',
      }),
    ).toStrictEqual(
      canonicalGrantKey({
        resource: 'https://example.com/mcp',
        issuer: 'https://auth.example/tenant',
      }),
    );
  });

  it.each([
    ['https://auth.example/tenant', 'https://auth.example/tenant/'],
    ['https://auth.example', 'https://Auth.example:443'],
  ])('Two issuer spellings are two keys: %s and %s', (earlier, now) => {
    const resource = 'https://r.example/mcp';

    expect(canonicalGrantKey({ resource, issuer: now })).not.toStrictEqual(
      canonicalGrantKey({ resource, issuer: earlier }),
    );
  });

  it('keeps another path, host, or issuer distinct', () => {
    const base = {
      resource: 'https://a.example/mcp',
      issuer: 'https://i.example',
    };

    const key = canonicalGrantKey(base);

    expect(
      canonicalGrantKey({ ...base, resource: 'https://a.example/other' }),
    ).not.toStrictEqual(key);
    expect(
      canonicalGrantKey({ ...base, resource: 'https://b.example/mcp' }),
    ).not.toStrictEqual(key);
    expect(
      canonicalGrantKey({ ...base, issuer: 'https://j.example' }),
    ).not.toStrictEqual(key);
  });

  it('Another issuer is another key', () => {
    const resource = 'https://a.example/mcp';

    const before = canonicalGrantKey({ resource, issuer: 'https://i.example' });
    const after = canonicalGrantKey({ resource, issuer: 'https://j.example' });

    expect(after.resource).toBe(before.resource);
    expect(after.issuer).not.toBe(before.issuer);
  });

  it('refuses a value that is not an absolute URL', () => {
    expect(() =>
      canonicalGrantKey({ resource: '/mcp', issuer: 'https://i.example' }),
    ).toThrow(TypeError);
  });
});
