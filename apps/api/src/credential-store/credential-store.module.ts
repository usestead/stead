import { Module } from '@nestjs/common';

import { InstanceConfigService } from '../instance-config/instance-config.service';

import { CREDENTIAL_KEY_RING as KEY_RING_TOKEN } from './keys/credential-key-ring';
import { parseCredentialKeys, type CredentialKeyRing } from './credential-keys';
import { CredentialResolver } from './credential-resolver';
import {
  CREDENTIAL_REFRESH_OPTIONS,
  DEFAULT_CREDENTIAL_REFRESH_OPTIONS,
  type CredentialRefreshOptions,
} from './credential-refresh-options';
import { CredentialKeyCheck } from './keys/credential-key-check';
import { protectStoredValue } from '../instance-config/configured-credentials';
import { McpGrantStore } from './mcp-grant-store';
import { McpGrants } from './storage/mcp-grants';
import { McpClientRegistrations } from './storage/mcp-client-registrations';
import { StoredCredentialRepository } from './storage/stored-credential.repository';
import { CREDENTIAL_REFERENCES } from './operations/credential-operations';

export const CREDENTIAL_KEY_RING = KEY_RING_TOKEN;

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
    {
      provide: McpGrantStore,
      inject: [
        InstanceConfigService,
        StoredCredentialRepository,
        CREDENTIAL_KEY_RING,
        CREDENTIAL_REFRESH_OPTIONS,
      ],
      useFactory: (
        config: InstanceConfigService,
        repository: StoredCredentialRepository,
        ring: CredentialKeyRing,
        options: CredentialRefreshOptions,
      ) =>
        new McpGrantStore({
          repository,
          ring,
          options,
          protect: (value) => protectStoredValue(config.config, value),
        }),
    },
  ],
  exports: [
    StoredCredentialRepository,
    McpClientRegistrations,
    McpGrants,
    McpGrantStore,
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
