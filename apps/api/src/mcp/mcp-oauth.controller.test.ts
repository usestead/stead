import type { INestApplication } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { AuthService } from '../auth/auth.service';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { BUILT_IN_DEFAULTS } from '../instance-config/stead-config-defaults';
import { MCP_WEB_ORIGIN, McpOAuthController } from './mcp-oauth.controller';

const ORIGIN = 'https://stead.example';

async function appWith(clientMetadataDocument: boolean) {
  const moduleRef = await Test.createTestingModule({
    controllers: [McpOAuthController],
    providers: [
      {
        provide: InstanceConfigService,
        useValue: {
          config: {
            ...BUILT_IN_DEFAULTS,
            mcpOAuth: { ...BUILT_IN_DEFAULTS.mcpOAuth, clientMetadataDocument },
          },
        },
      },
      { provide: MCP_WEB_ORIGIN, useValue: ORIGIN },
      { provide: AuthService, useValue: { validateToken: vi.fn() } },
      { provide: Reflector, useClass: Reflector },
      { provide: APP_GUARD, useClass: SessionAuthGuard },
    ],
  }).compile();

  const app: INestApplication<Server> = moduleRef.createNestApplication();
  await app.init();

  return app;
}

describe('McpOAuthController', () => {
  it('The client document content, with no session', async () => {
    const app = await appWith(true);

    try {
      const response = await request(app.getHttpServer())
        .get('/api/v1/oauth/mcp/client.json')
        .expect(200);

      expect(response.body).toStrictEqual({
        client_id: `${ORIGIN}/oauth/mcp/client.json`,
        client_name: 'Stead',
        redirect_uris: [`${ORIGIN}/oauth/mcp/callback`],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        application_type: 'web',
      });
    } finally {
      await app.close();
    }
  });

  it('The document ignores the request host', async () => {
    const app = await appWith(true);

    try {
      const response = await request(app.getHttpServer())
        .get('/api/v1/oauth/mcp/client.json')
        .set('Host', 'attacker.example')
        .set('X-Forwarded-Host', 'attacker.example')
        .expect(200);

      expect(response.body).toMatchObject({
        client_id: `${ORIGIN}/oauth/mcp/client.json`,
        redirect_uris: [`${ORIGIN}/oauth/mcp/callback`],
      });
      expect(JSON.stringify(response.body)).not.toContain('attacker');
    } finally {
      await app.close();
    }
  });

  it('The switch is off: the document answers 404', async () => {
    const app = await appWith(false);

    try {
      await request(app.getHttpServer())
        .get('/api/v1/oauth/mcp/client.json')
        .expect(404);
    } finally {
      await app.close();
    }
  });
});
