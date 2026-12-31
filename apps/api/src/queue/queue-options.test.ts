import { ConfigService } from '@nestjs/config';
import { PgBossModule } from '@wavezync/nestjs-pgboss';

describe('the pg-boss options of QueueModule', () => {
  it('leave the spans of the queue to job-trace.ts', async () => {
    const register = vi.spyOn(PgBossModule, 'forRootAsync');
    await import('./queue.module.js');
    const [options] = register.mock.calls[0] ?? [];

    const made: unknown = await options?.useFactory?.(
      new ConfigService({ POSTGRES_URL: 'postgres://db/stead' }),
    );

    expect(made).toEqual({
      connectionString: 'postgres://db/stead',
      openTelemetry: { enabled: false },
    });
  });
});
