import { Module } from '@nestjs/common';

import { InstanceConfigService } from '../instance-config/instance-config.service';

import { CREDENTIAL_KEY_RING as KEY_RING_TOKEN } from './keys/credential-key-ring';
import { parseCredentialKeys } from './credential-keys';
import { CredentialResolver } from './credential-resolver';
import {
  CREDENTIAL_REFRESH_OPTIONS,
  DEFAULT_CREDENTIAL_REFRESH_OPTIONS,
} from './credential-refresh-options';
import { CredentialKeyCheck } from './keys/credential-key-check';
import { McpGrants } from './storage/mcp-grants';
import { McpClientRegistrations } from './storage/mcp-client-registrations';
import { OwnerGrantRepository } from './storage/owner-grant.repository';
import { OwnerMcpGrants } from './storage/owner-mcp-grants';
import { OwnerMcpBindings } from './storage/owner-mcp-bindings';
import { OwnerMcpServers } from './storage/owner-mcp-servers';
import { OwnerMcpLogins } from './storage/owner-mcp-logins';
import { StoredCredentialRepository } from './storage/stored-credential.repository';
import { CREDENTIAL_REFERENCES } from './operations/credential-operations';

export const CREDENTIAL_KEY_RING = KEY_RING_TOKEN;

export { StoredCredentialRepository } from './storage/stored-credential.repository';

@Module({
  providers: [
    {
      provide: CREDENTIAL_REFERENCES,
      inject: [InstanceConfigService],
      useFactory: (config: InstanceConfigService) =>
        config.config.credentialReferences,
    },
    StoredCredentialRepository,
    McpClientRegistrations,
    McpGrants,
    CredentialKeyCheck,
    {
      provide: CREDENTIAL_KEY_RING,
      inject: [InstanceConfigService],
      useFactory: (config: InstanceConfigService) =>
        parseCredentialKeys(config.config.credentialStore.keys),
    },
    CredentialResolver,
    {
      provide: CREDENTIAL_REFRESH_OPTIONS,
      useValue: DEFAULT_CREDENTIAL_REFRESH_OPTIONS,
    },
  ],
  exports: [
    StoredCredentialRepository,
    McpClientRegistrations,
    McpGrants,
    CREDENTIAL_KEY_RING,
    CREDENTIAL_REFERENCES,
    CredentialResolver,
    CREDENTIAL_REFRESH_OPTIONS,
  ],
})
export class CredentialStoreModule {}

/**
 * The MCP grant and client registration stores without the startup key check:
 * `mcp:status` and `mcp:disconnect` read rows without decrypting them, so they
 * run when a key was removed.
 */
@Module({
  providers: [
    StoredCredentialRepository,
    McpClientRegistrations,
    McpGrants,
    {
      provide: CREDENTIAL_KEY_RING,
      inject: [InstanceConfigService],
      useFactory: (config: InstanceConfigService) =>
        parseCredentialKeys(config.config.credentialStore.keys),
    },
  ],
  exports: [McpClientRegistrations, McpGrants, CREDENTIAL_KEY_RING],
})
export class McpGrantStoreModule {}

/**
 * The MCP grants and logins of owners, on the owner RLS lane. Owner HTTP
 * routes import it, and the Run worker does for the Workspace client sets,
 * which read only the grants of the Chat's owner. No operator command and no
 * shared operator runtime reads an owner grant.
 */
@Module({
  providers: [
    OwnerGrantRepository,
    OwnerMcpGrants,
    OwnerMcpLogins,
    OwnerMcpBindings,
    OwnerMcpServers,
    {
      provide: CREDENTIAL_KEY_RING,
      inject: [InstanceConfigService],
      useFactory: (config: InstanceConfigService) =>
        parseCredentialKeys(config.config.credentialStore.keys),
    },
  ],
  exports: [OwnerMcpGrants, OwnerMcpLogins, OwnerMcpBindings, OwnerMcpServers],
})
export class OwnerGrantStoreModule {}
