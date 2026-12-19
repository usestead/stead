import { Module } from '@nestjs/common';

import { getAllowedWebOrigins } from '../app.setup';
import {
  CredentialStoreModule,
  OwnerGrantStoreModule,
} from '../credential-store/credential-store.module';
import { McpClientRegistrations } from '../credential-store/mcp-client-registrations';
import { OwnerMcpGrants } from '../credential-store/mcp-grants';
import { protectStoredValue } from '../instance-config/configured-credentials';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { resolveHost } from '../web/execute';
import { MCP_WEB_ORIGIN, McpOAuthController } from './mcp-oauth.controller';
import { McpClientRegistry } from './oauth/client-registry';
import {
  OWNER_GRANT_DISCONNECT_DEPS,
  OwnerMcpGrantsController,
} from './owner-mcp-grants.controller';
import type { OwnerGrantDisconnectDeps } from './owner-grants/owner-grant-disconnect';

@Module({
  imports: [CredentialStoreModule, OwnerGrantStoreModule],
  controllers: [McpOAuthController, OwnerMcpGrantsController],
  providers: [
    {
      provide: OWNER_GRANT_DISCONNECT_DEPS,
      inject: [InstanceConfigService, OwnerMcpGrants, McpClientRegistrations],
      useFactory: (
        config: InstanceConfigService,
        grants: OwnerMcpGrants,
        registrations: McpClientRegistrations,
      ): OwnerGrantDisconnectDeps => ({
        grants,
        registrations,
        clients: config.config.mcpOAuth.clients,
        privateHosts: config.config.mcpOAuth.privateHosts,
        resolve: resolveHost,
        protect: (value) => protectStoredValue(config.config, value),
      }),
    },
    {
      provide: MCP_WEB_ORIGIN,
      useFactory: () => getAllowedWebOrigins()[0],
    },
    {
      provide: McpClientRegistry,
      inject: [InstanceConfigService, McpClientRegistrations, MCP_WEB_ORIGIN],
      useFactory: (
        config: InstanceConfigService,
        store: McpClientRegistrations,
        webOrigin: string,
      ) =>
        new McpClientRegistry({
          store,
          settings: config.config.mcpOAuth,
          webOrigin,
          resolve: resolveHost,
        }),
    },
  ],
  exports: [McpClientRegistry],
})
export class McpOAuthModule {}
