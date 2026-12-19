import { Module } from '@nestjs/common';

import { getAllowedWebOrigins } from '../app.setup';
import { CredentialStoreModule } from '../credential-store/credential-store.module';
import { McpClientRegistrations } from '../credential-store/mcp-client-registrations';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { resolveHost } from '../web/execute';
import { MCP_WEB_ORIGIN, McpOAuthController } from './mcp-oauth.controller';
import { McpClientRegistry } from './oauth/client-registry';

@Module({
  imports: [CredentialStoreModule],
  controllers: [McpOAuthController],
  providers: [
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
