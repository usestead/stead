import { Controller, Get, Inject, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { Server } from 'node:http';
import request from 'supertest';

import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { Public } from '../auth/public.decorator';
import { orgUnits } from '../db/schema';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';

/** A bind value the driver echoes back in its own error message. */
const OWNER_VALUE = 'owner-sentinel-7f3a';

@Controller('failed-query')
class FailedQueryController {
  constructor(
    @Inject('DB_DEV')
    private readonly db: PostgresJsDatabase,
  ) {}

  @Public()
  @Get()
  async fail(): Promise<void> {
    // Bound as a parameter, then echoed by Postgres in a 22P02 message:
    // `invalid input syntax for type uuid: "owner-sentinel-7f3a"`.
    await this.db
      .select({ id: orgUnits.id })
      .from(orgUnits)
      .where(eq(orgUnits.id, OWNER_VALUE));
  }
}

describe('installation exception filter — failed query', () => {
  let app: INestApplication<Server>;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [FailedQueryController],
    })
      .overrideProvider(CanonicalSearchCoverageService)
      .useValue({ assertReady: () => Promise.resolve() })
      .compile();

    app = mod.createNestApplication();
    configureApp(app);
    await app.listen(0);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('logs the error class, SQLSTATE, and route, and no statement or bind value', async () => {
    const written: Array<string> = [];

    const stderr = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation((chunk: string | Uint8Array) => {
        written.push(String(chunk));

        return true;
      });

    try {
      const res = await request(app.getHttpServer()).get('/failed-query');

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        statusCode: 500,
        message: 'Internal server error',
      });
    } finally {
      stderr.mockRestore();
    }

    const log = written.join('');

    expect(log).toContain('DrizzleQueryError');
    expect(log).toContain('SQLSTATE 22P02');
    expect(log).toContain('GET /failed-query');
    expect(log).not.toContain(OWNER_VALUE);
    expect(log).not.toContain('params');
    expect(log).not.toContain('org_units');
  });
});
