import { Module } from '@nestjs/common';

import { CoreInfraModule } from '../../core-infra.module';
import { InstanceConfigService } from '../../instance-config/instance-config.service';
import { CodexLoginService } from '../codex/codex-login';
import { CREDENTIAL_KEY_RING } from '../keys/credential-key-ring';
import { parseCredentialKeys } from '../credential-keys';
import { CredentialStoreModule } from '../credential-store.module';
import { StoredCredentialRepository } from '../storage/stored-credential.repository';
import {
  CREDENTIAL_REFERENCES,
  CredentialOperations,
} from './credential-operations';

@Module({
  imports: [CoreInfraModule, CredentialStoreModule],
  providers: [CredentialOperations, CodexLoginService],
})
export class CredentialCommandModule {}

@Module({
  imports: [CoreInfraModule],
  providers: [
    StoredCredentialRepository,
    {
      provide: CREDENTIAL_KEY_RING,
      inject: [InstanceConfigService],
      useFactory: (config: InstanceConfigService) =>
        parseCredentialKeys(config.config.credentialStore.keys),
    },
    {
      provide: CREDENTIAL_REFERENCES,
      inject: [InstanceConfigService],
      useFactory: (config: InstanceConfigService) =>
        config.config.credentialReferences,
    },
    CredentialOperations,
    CodexLoginService,
  ],
})
export class CredentialMaintenanceModule {}

/**
 * The module a `credential` command boots. Status and disconnect read no
 * payload, and the purge exists to remove the rows of a key that the startup
 * key check would refuse, so these boot without that check.
 */
export function credentialCommandModuleFor(argv: ReadonlyArray<string>) {
  const withoutKeyCheck =
    argv[0] === 'status' ||
    argv[0] === 'disconnect' ||
    (argv[0] === 'rotate-keys' && argv[1] === '--purge-missing');

  return withoutKeyCheck
    ? CredentialMaintenanceModule
    : CredentialCommandModule;
}
