import 'reflect-metadata';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { CredentialStoreModule } from './credential-store.module';
import { McpGrants } from './storage/mcp-grants';

const providersSchema = z.array(z.custom<unknown>());

describe('CredentialStoreModule', () => {
  it('provides the MCP grant store beside the registrations', () => {
    const providers = providersSchema.parse(
      Reflect.getMetadata('providers', CredentialStoreModule) ?? [],
    );

    expect(providers).toContain(McpGrants);
  });
});
