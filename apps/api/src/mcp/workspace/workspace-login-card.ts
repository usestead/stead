import type { CredentialKeyRing } from '../../credential-store/credential-keys';
import type { McpLoginCard, WorkspaceLoginCard } from '../mcp-login-card';
import type { McpRuntimeLogin } from '../mcp-runtime.service';
import type { WorkspaceServerConfig } from './machine-workspace-servers';
import { keyedDefinitionDigest } from '../oauth/definition-digest';
import { workspaceEntryFacts } from '../owner-logins/owner-binding';
import { registrableDomainWarning } from '../owner-logins/registrable-domain';

/** The entry as the Machine reported it: what the digest covers. */
export type WorkspaceLoginEntry = Readonly<{ url: string; scope?: string }>;

/**
 * The card of one Workspace entry with `oauth` in `auth`: Connect when no
 * usable grant exists, Confirm with the digest of the entry as it is now when
 * a usable grant exists and no binding applies (D8, L7).
 */
export function workspaceLoginCard(
  ring: CredentialKeyRing,
  entry: WorkspaceLoginEntry,
  state: McpRuntimeLogin,
  root: string,
): WorkspaceLoginCard {
  const resource = new URL(state.resource);
  const issuerHost = new URL(state.login.issuer).hostname;
  const warning = registrableDomainWarning(resource.hostname, issuerHost);

  const base = {
    serverName: state.serverId,
    resourceOrigin: resource.origin,
    issuerHost,
    ...(warning !== undefined && { warning }),
  };

  if (state.login.action === 'connect') return { ...base, action: 'connect' };

  const digest = keyedDefinitionDigest(
    ring,
    workspaceEntryFacts(state.serverId, entry),
  );

  return {
    ...base,
    action: 'confirm',
    confirm: {
      root,
      resource: state.resource,
      issuer: state.login.issuer,
      digest: digest.digest,
      digestKeyId: digest.keyId,
    },
  };
}

/** The card of each entry with `oauth` whose last connect named an action. */
export function workspaceLoginCards(
  ring: CredentialKeyRing,
  set: Readonly<{
    root: string;
    configs: ReadonlyArray<WorkspaceServerConfig>;
    logins: ReadonlyArray<McpRuntimeLogin>;
  }>,
): ReadonlyArray<McpLoginCard> {
  const { root, configs, logins } = set;

  return logins.flatMap((state) => {
    const config = configs.find(({ id }) => id === state.serverId);

    if (config?.state !== 'configured' || !('oauth' in config.definition)) {
      return [];
    }

    const { url, oauth } = config.definition;

    return [
      workspaceLoginCard(
        ring,
        { url, ...(oauth.scope !== undefined && { scope: oauth.scope }) },
        state,
        root,
      ),
    ];
  });
}
