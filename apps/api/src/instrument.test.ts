import * as Sentry from '@sentry/nestjs';
import { DrizzleQueryError } from 'drizzle-orm';
import postgres from 'postgres';

vi.mock('@sentry/nestjs', () => ({ init: vi.fn() }));

vi.mock('dotenv', () => ({ config: vi.fn() }));

const OWNER_VALUE = 'owner-sentinel-7f3a';

/** The options the entrypoint's first import hands `Sentry.init`. */
async function initOptions(): Promise<Sentry.NodeOptions | undefined> {
  vi.stubEnv('SENTRY_DSN', 'https://public@o0.ingest.sentry.io/1');
  await import('./instrument.js');

  return vi.mocked(Sentry.init).mock.lastCall?.[0];
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('instrument', () => {
  it('reports a failed query without the driver text', async () => {
    const options = await initOptions();

    const driver = Object.assign(
      new postgres.PostgresError(
        `invalid input syntax for type uuid: "${OWNER_VALUE}"`,
      ),
      { code: '22P02' },
    );

    const failure = new DrizzleQueryError(
      'select $1::uuid',
      [OWNER_VALUE],
      driver,
    );

    const event = options?.beforeSend?.(
      {
        type: undefined,
        exception: {
          values: [
            { type: 'DrizzleQueryError', value: failure.message },
            { type: 'PostgresError', value: driver.message },
          ],
        },
      },
      { originalException: failure },
    );

    expect(event).toEqual({
      type: undefined,
      exception: {
        values: [
          { type: 'DrizzleQueryError', value: 'Failed query (SQLSTATE 22P02)' },
          { type: 'PostgresError', value: 'Failed query (SQLSTATE 22P02)' },
        ],
      },
    });
  });

  it("drops a failed query span's status message", async () => {
    const options = await initOptions();

    const span = (op: string) => ({
      trace_id: '0123456789abcdef0123456789abcdef',
      span_id: '0123456789abcdef',
      name: 'select org_units',
      start_timestamp: 0,
      status: 'error' as const,
      is_segment: false,
      attributes: {
        'sentry.op': op,
        'sentry.status.message': `invalid input syntax for type uuid: "${OWNER_VALUE}"`,
        'db.response.status_code': '22P02',
      },
    });

    expect(options?.beforeSendSpan?.(span('db'))?.attributes).toEqual({
      'sentry.op': 'db',
      'db.response.status_code': '22P02',
    });
    expect(options?.beforeSendSpan?.(span('http.client'))).toEqual(
      span('http.client'),
    );
  });
});
