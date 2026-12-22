import { describe, expect, it } from 'vitest';

import { grantRing } from '../../testing/mcp-grant-fixtures';
import { definitionDigestMatches } from '../oauth/definition-digest';
import { workspaceEntryFacts } from '../owner-logins/owner-binding';
import { workspaceLoginCard } from './workspace-login-card';

const ROOT = 'machine://devl/srv/work';
const ENTRY = { url: 'https://mcp.example.com/mcp', scope: 'read' };

function stateOf(issuer: string, action: 'connect' | 'confirm') {
  return {
    serverId: 'docs',
    resource: 'https://mcp.example.com/mcp',
    login: { issuer, action },
  };
}

describe('workspaceLoginCard', () => {
  it('The owner connects from the result: a Connect card holds no digest and no URL', () => {
    expect(
      workspaceLoginCard(
        grantRing,
        ENTRY,
        stateOf('https://auth.example.com', 'connect'),
        ROOT,
      ),
    ).toStrictEqual({
      serverName: 'docs',
      resourceOrigin: 'https://mcp.example.com',
      issuerHost: 'auth.example.com',
      action: 'connect',
    });
  });

  it('The owner confirms from the result: a Confirm card holds the digest of the entry as it is now', () => {
    const card = workspaceLoginCard(
      grantRing,
      ENTRY,
      stateOf('https://auth.example.com', 'confirm'),
      ROOT,
    );

    expect(card).toMatchObject({
      serverName: 'docs',
      action: 'confirm',
      confirm: {
        root: ROOT,
        resource: 'https://mcp.example.com/mcp',
        issuer: 'https://auth.example.com',
        digestKeyId: grantRing.primary?.id,
      },
    });

    const confirm = card.confirm;

    if (confirm === undefined) throw new Error('expected a Confirm card');

    expect(
      definitionDigestMatches(grantRing, workspaceEntryFacts('docs', ENTRY), {
        digest: confirm.digest,
        keyId: confirm.digestKeyId,
      }),
    ).toBe(true);
    expect(
      definitionDigestMatches(
        grantRing,
        workspaceEntryFacts('docs', { url: ENTRY.url }),
        { digest: confirm.digest, keyId: confirm.digestKeyId },
      ),
    ).toBe(false);
  });

  it('A card names another registrable domain', () => {
    expect(
      workspaceLoginCard(
        grantRing,
        ENTRY,
        stateOf('https://login.other.net', 'connect'),
        ROOT,
      ).warning,
    ).toBe('Login is handled by login.other.net, not mcp.example.com');
  });

  it('A card of the same registrable domain has no warning', () => {
    expect(
      workspaceLoginCard(
        grantRing,
        ENTRY,
        stateOf('https://auth.example.com', 'connect'),
        ROOT,
      ),
    ).not.toHaveProperty('warning');
  });
});
