import 'reflect-metadata';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  CredentialStoreModule,
  McpGrantStoreModule,
} from '../../credential-store/credential-store.module';
import { CredentialKeyCheck } from '../../credential-store/keys/credential-key-check';
import { McpLoginModule, McpMaintenanceModule } from './mcp-commands.module';

const listSchema = z.array(z.custom<unknown>());

function metadata(
  key: string,
  target: typeof McpLoginModule,
): ReadonlyArray<unknown> {
  return listSchema.parse(Reflect.getMetadata(key, target) ?? []);
}

describe('the MCP command modules', () => {
  it('The command starts no server: neither module has a controller', () => {
    expect(metadata('controllers', McpLoginModule)).toEqual([]);
    expect(metadata('controllers', McpMaintenanceModule)).toEqual([]);
  });

  it('status and disconnect start without the key check', () => {
    expect(metadata('imports', McpMaintenanceModule)).toContain(
      McpGrantStoreModule,
    );

    expect(metadata('imports', McpMaintenanceModule)).not.toContain(
      CredentialStoreModule,
    );

    expect(metadata('providers', McpGrantStoreModule)).not.toContain(
      CredentialKeyCheck,
    );
  });

  it('login keeps the key check through the credential store module', () => {
    expect(metadata('imports', McpLoginModule)).toContain(
      CredentialStoreModule,
    );
  });
});
