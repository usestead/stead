import { Module } from '@nestjs/common';

import { CoreInfraModule } from '../../core-infra.module';
import { getAllowedWebOrigins } from '../../app.setup';
import { InstanceConfigService } from '../../instance-config/instance-config.service';
import {
  CredentialStoreModule,
  McpGrantStoreModule,
} from '../../credential-store/credential-store.module';
import { McpClientRegistrations } from '../../credential-store/mcp-client-registrations';
import { resolveHost } from '../../web/execute';
import { McpClientRegistry } from '../oauth/client-registry';

const registryProvider = {
  provide: McpClientRegistry,
  inject: [InstanceConfigService, McpClientRegistrations],
  useFactory: (config: InstanceConfigService, store: McpClientRegistrations) =>
    new McpClientRegistry({
      store,
      settings: config.config.mcpOAuth,
      webOrigin: getAllowedWebOrigins()[0] ?? '',
      resolve: resolveHost,
    }),
};

/** `mcp:login`: checks the key ring at startup, as the credential commands do. */
@Module({
  imports: [CoreInfraModule, CredentialStoreModule],
  providers: [registryProvider],
})
export class McpLoginModule {}

/**
 * `mcp:status` and `mcp:disconnect` run with a missing key: they skip the
 * startup key check and read rows without decrypting them.
 */
@Module({
  imports: [CoreInfraModule, McpGrantStoreModule],
})
export class McpMaintenanceModule {}
