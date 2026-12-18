import { createInterface } from 'node:readline';

import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { config } from 'dotenv';

import { CREDENTIAL_KEY_RING } from '../../credential-store/credential-store.module';
import type { CredentialKeyRing } from '../../credential-store/credential-keys';
import { McpClientRegistrations } from '../../credential-store/mcp-client-registrations';
import {
  CredentialKeyCheckError,
  McpGrants,
} from '../../credential-store/mcp-grants';
import { BUILT_IN_FEATURES } from '../../features';
import { installFeatures } from '../../features/registry';
import { loadInstanceConfig } from '../../instance-config/config-loader';
import { InstanceConfigService } from '../../instance-config/instance-config.service';
import { getAllowedWebOrigins } from '../../app.setup';
import { resolveHost } from '../../web/execute';
import { runMcpCommand } from './cli-commands';
import { createMcpCommandDependencies } from './command-environment';
import { McpClientRegistry } from '../oauth/client-registry';
import { McpMaintenanceModule, McpLoginModule } from './mcp-commands.module';

config({ path: '.env.local' });

const MAINTENANCE_COMMANDS = new Set(['status', 'disconnect']);

type LineInput = {
  readonly lines: AsyncIterable<string>;
  readonly close: () => void;
};

function lineInputFor(command: string | undefined): LineInput {
  if (command !== 'login') {
    return { lines: (async function* () {})(), close: () => undefined };
  }

  const input = createInterface({ input: process.stdin });

  return { lines: input, close: () => input.close() };
}

function registryOf(
  app: INestApplicationContext,
  isLogin: boolean,
): { readonly registry?: McpClientRegistry } {
  return isLogin ? { registry: app.get(McpClientRegistry) } : {};
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const isLogin = !MAINTENANCE_COMMANDS.has(argv[0] ?? '');

  installFeatures(BUILT_IN_FEATURES);

  const app = await NestFactory.createApplicationContext(
    isLogin ? McpLoginModule : McpMaintenanceModule,
    { logger: ['error', 'warn'] },
  );

  const input = lineInputFor(argv[0]);

  const { deps, dispose } = createMcpCommandDependencies({
    config: app.get(InstanceConfigService).config,
    reloadConfig: () => loadInstanceConfig(),
    ring: app.get<CredentialKeyRing>(CREDENTIAL_KEY_RING),
    grants: app.get(McpGrants),
    registrations: app.get(McpClientRegistrations),
    ...registryOf(app, isLogin),
    webOrigin: getAllowedWebOrigins()[0] ?? '',
    resolve: resolveHost,
    lines: input.lines,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  });

  try {
    return await runMcpCommand(argv, deps);
  } finally {
    input.close();
    dispose();
    await app.close().catch(() => undefined);
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(
      error instanceof CredentialKeyCheckError
        ? error.message
        : 'mcp command failed',
    );
    process.exit(1);
  });
