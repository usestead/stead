import { describe, expect, it } from 'vitest';

import { registrableDomainWarning } from './registrable-domain';

describe('registrableDomainWarning', () => {
  it('Another registrable domain gets a warning', () => {
    expect(registrableDomainWarning('mcp.example.com', 'login.other.net')).toBe(
      'Login is handled by login.other.net, not mcp.example.com',
    );
  });

  it.each([
    ['mcp.example.com', 'auth.example.com'],
    ['mcp.example.co.uk', 'example.co.uk'],
    ['10.0.0.5', '10.0.0.5'],
  ])('The same registrable domain gets no warning: %s and %s', (a, b) => {
    expect(registrableDomainWarning(a, b)).toBeUndefined();
  });

  it.each([
    ['A public suffix is not one domain', 'a.github.io', 'b.github.io'],
    ['Two registrations under a country suffix', 'a.co.uk', 'b.co.uk'],
    ['An IP literal is its own domain', '10.0.0.5', '10.0.0.6'],
    ['An IPv6 literal is its own domain', '[::1]', '[::2]'],
    [
      'A host with no registrable domain is its own',
      'localhost',
      'auth.localhost',
    ],
  ])('%s', (_name, resourceHost, issuerHost) => {
    expect(registrableDomainWarning(resourceHost, issuerHost)).toBe(
      `Login is handled by ${issuerHost}, not ${resourceHost}`,
    );
  });
});
