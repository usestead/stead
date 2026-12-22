import { Inject, Injectable, OnModuleInit } from '@nestjs/common';

import { InstanceConfigService } from '../../instance-config/instance-config.service';

import { CREDENTIAL_KEY_RING } from './credential-key-ring';
import type { CredentialKeyRing } from '../credential-keys';
import { StoredCredentialRepository } from '../storage/stored-credential.repository';

export class CredentialKeyCheckError extends Error {}

/** `keyIds` are the distinct key ids of every row, owner rows included. */
export function assertKeysCoverStore(
  keyIds: ReadonlyArray<string>,
  ring: CredentialKeyRing,
): void {
  if (keyIds.length > 0 && ring.byId.size === 0) {
    throw new CredentialKeyCheckError(
      'credentialStore.keys: required because the store holds Credentials',
    );
  }

  for (const keyId of keyIds) {
    if (!ring.byId.has(keyId)) {
      throw new CredentialKeyCheckError(
        `stored Credential key id ${keyId} has no configured key in credentialStore.keys`,
      );
    }
  }
}

@Injectable()
export class CredentialKeyCheck implements OnModuleInit {
  constructor(
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigService,
    @Inject(StoredCredentialRepository)
    private readonly repository: StoredCredentialRepository,
    @Inject(CREDENTIAL_KEY_RING)
    private readonly ring: CredentialKeyRing,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.instanceConfig.configFileFound !== true) return;

    assertKeysCoverStore(await this.repository.keyIdsInUse(), this.ring);
  }
}
