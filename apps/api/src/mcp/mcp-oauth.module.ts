import { Module } from '@nestjs/common';

import { getAllowedWebOrigins } from '../app.setup';
import {
  CREDENTIAL_KEY_RING,
  CredentialStoreModule,
  OwnerGrantStoreModule,
} from '../credential-store/credential-store.module';
import { McpClientRegistrations } from '../credential-store/mcp-client-registrations';
import {
  OwnerMcpBindings,
  OwnerMcpGrants,
  OwnerMcpLogins,
  OwnerMcpServers,
} from '../credential-store/mcp-grants';
import type { CredentialKeyRing } from '../credential-store/credential-keys';
import { TenantDbService } from '../db/tenant-db.service';
import { MachineConnector } from '../machines/machine-connector.service';
import { MachinesModule } from '../machines/machines.module';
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
import {
  OWNER_CONNECT_DEPS,
  OwnerMcpLoginsController,
} from './owner-mcp-logins.controller';
import {
  OWNER_BINDING_DEPS,
  OwnerMcpBindingsController,
} from './owner-mcp-bindings.controller';
import {
  OWNER_SERVER_DEPS,
  OwnerMcpServersController,
  type OwnerServerRouteDeps,
} from './owner-mcp-servers.controller';
import {
  ownerBindingDeps,
  ownerLoginDeps,
  ownerLoginRouteDeps,
  readDeclaredEntry,
  type OwnerLoginContext,
} from './owner-logins/owner-login-wiring';
import type { OwnerLoginRouteDeps } from './owner-logins/owner-connect';
import type { OwnerLoginDeps } from './owner-logins/owner-login';
import { readMachineOAuthEntry } from './workspace/machine-workspace-servers';

const OWNER_LOGIN_CONTEXT = Symbol('OWNER_LOGIN_CONTEXT');
const OWNER_LOGIN_DEPS = Symbol('OWNER_LOGIN_DEPS');

@Module({
  imports: [CredentialStoreModule, OwnerGrantStoreModule, MachinesModule],
  controllers: [
    McpOAuthController,
    OwnerMcpGrantsController,
    OwnerMcpLoginsController,
    OwnerMcpBindingsController,
    OwnerMcpServersController,
  ],
  providers: [
    {
      provide: OWNER_SERVER_DEPS,
      inject: [InstanceConfigService, OwnerMcpServers, OwnerMcpGrants],
      useFactory: (
        config: InstanceConfigService,
        servers: OwnerMcpServers,
        grants: OwnerMcpGrants,
      ): OwnerServerRouteDeps => ({
        servers,
        grants,
        operatorServerIds: () => Object.keys(config.config.mcpServers),
        protect: (value) => protectStoredValue(config.config, value),
      }),
    },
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
      provide: OWNER_LOGIN_CONTEXT,
      inject: [CREDENTIAL_KEY_RING, MachineConnector, OwnerMcpServers],
      useFactory: (
        ring: CredentialKeyRing,
        connector: MachineConnector,
        servers: OwnerMcpServers,
      ): OwnerLoginContext => ({
        ring,
        readEntry: (target, serverName) =>
          readMachineOAuthEntry(
            connector,
            { machine: target.machine, path: target.rootPath },
            serverName,
          ),
        readDeclared: (ownerUserId, serverName) =>
          readDeclaredEntry(servers, ownerUserId, serverName),
      }),
    },
    {
      provide: OWNER_LOGIN_DEPS,
      inject: [
        OWNER_GRANT_DISCONNECT_DEPS,
        OwnerMcpLogins,
        McpClientRegistry,
        OWNER_LOGIN_CONTEXT,
      ],
      useFactory: ownerLoginDeps,
    },
    {
      provide: OWNER_CONNECT_DEPS,
      inject: [
        OWNER_LOGIN_DEPS,
        OwnerMcpLogins,
        OwnerMcpServers,
        TenantDbService,
      ],
      useFactory: (
        login: OwnerLoginDeps,
        bindings: OwnerMcpLogins,
        declarations: OwnerMcpServers,
        tenantDb: TenantDbService,
      ) => ownerLoginRouteDeps(login, { bindings, declarations }, tenantDb),
    },
    {
      provide: OWNER_BINDING_DEPS,
      inject: [
        OWNER_CONNECT_DEPS,
        OwnerMcpBindings,
        OwnerMcpGrants,
        InstanceConfigService,
      ],
      useFactory: (
        route: OwnerLoginRouteDeps,
        bindings: OwnerMcpBindings,
        grants: OwnerMcpGrants,
        config: InstanceConfigService,
      ) => ownerBindingDeps(route, { bindings, grants }, config),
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
