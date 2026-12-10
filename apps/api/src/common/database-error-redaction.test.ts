import { isString } from '@workspace/runtime-safety';
import {
  createTransport,
  defaultStackParser,
  linkedErrorsIntegration,
  NodeClient,
  Scope,
} from '@sentry/nestjs';
import { DrizzleQueryError } from 'drizzle-orm';
import postgres from 'postgres';

import {
  databaseFailureSummary,
  redactDatabaseError,
  redactDatabaseEvent,
} from './database-error-redaction';

const OWNER_VALUE = 'owner-sentinel-7f3a';

/** A unique violation as postgres.js raises it, under Drizzle's wrapper. */
function failedInsert(): DrizzleQueryError {
  const driver = Object.assign(
    new postgres.PostgresError(
      'duplicate key value violates unique constraint "owner_name"',
    ),
    {
      code: '23505',
      detail: `Key (name)=(${OWNER_VALUE}) already exists.`,
      constraint_name: 'owner_name',
      table_name: 'owners',
    },
  );

  // With `paramsInErrors`, Drizzle also puts the bind values in the message.
  return new DrizzleQueryError(
    'insert into "owners" ("name") values ($1)',
    [OWNER_VALUE],
    driver,
  );
}

describe('redactDatabaseError', () => {
  it('keeps the class, SQLSTATE, schema names, route, and frames only', () => {
    const failure = failedInsert();
    const redacted = redactDatabaseError(failure, 'POST /owners');

    expect(redacted).toBeInstanceOf(Error);
    expect(redacted).not.toBe(failure);
    expect(redacted).toMatchObject({
      name: 'DrizzleQueryError',
      message:
        'Failed query (SQLSTATE 23505, constraint owner_name, table owners) on POST /owners',
    });
    expect(Object.keys(redacted ?? {})).toEqual(['name']);
    expect(redacted?.cause).toBeUndefined();
    expect(redacted?.stack).toMatch(
      /^DrizzleQueryError: Failed query \(SQLSTATE 23505.*\n {4}at /,
    );
    expect(redacted?.stack).not.toContain(OWNER_VALUE);
    expect(redacted?.stack).not.toContain('insert into');
  });

  it('omits the route when none is given and keeps a stack without frames', () => {
    const failure = failedInsert();

    failure.stack = 'DrizzleQueryError: no frames';

    const redacted = redactDatabaseError(failure);

    expect(redacted?.message).toBe(
      'Failed query (SQLSTATE 23505, constraint owner_name, table owners)',
    );
    expect(redacted?.stack).toBe(`DrizzleQueryError: ${redacted?.message}`);
  });

  it('finds a database error under a wrapper', () => {
    const wrapper = new Error('settlement failed', { cause: failedInsert() });

    expect(databaseFailureSummary(wrapper)).toBe(
      'Failed query (SQLSTATE 23505, constraint owner_name, table owners)',
    );
  });

  it('summarizes a failure the driver did not describe', () => {
    expect(databaseFailureSummary(new DrizzleQueryError('select 1', []))).toBe(
      'Failed query',
    );
  });

  it('leaves any other error alone', () => {
    const other = new TypeError('plain failure');

    expect(redactDatabaseError(other, 'GET /')).toBeUndefined();
    expect(redactDatabaseError('not an error')).toBeUndefined();
  });
});

/** The envelope Sentry sends for `error`, captured as `Sentry.captureException` does. */
async function reportedEnvelope(error: Error): Promise<string> {
  const sent: Array<string> = [];
  const decoder = new TextDecoder();

  const client = new NodeClient({
    dsn: 'https://public@o0.ingest.sentry.io/1',
    beforeSend: (event, hint) =>
      redactDatabaseEvent(event, hint.originalException),
    integrations: [linkedErrorsIntegration()],
    stackParser: defaultStackParser,
    transport: (options) =>
      createTransport(options, (request) => {
        sent.push(
          isString(request.body) ? request.body : decoder.decode(request.body),
        );

        return Promise.resolve({ statusCode: 200 });
      }),
  });

  const scope = new Scope();

  client.init();
  scope.setClient(client);
  // The scope hands the error over as the hint's `originalException`.
  scope.captureException(error);
  await client.flush(2000);

  return sent.join('');
}

describe('redactDatabaseEvent as Sentry beforeSend', () => {
  it('reports the classes and SQLSTATE, without the statement or values', async () => {
    const envelope = await reportedEnvelope(failedInsert());

    expect(envelope).toContain('"type":"DrizzleQueryError"');
    expect(envelope).toContain('"type":"PostgresError"');
    expect(envelope).toContain(
      'Failed query (SQLSTATE 23505, constraint owner_name, table owners)',
    );
    expect(envelope).not.toContain(OWNER_VALUE);
    expect(envelope).not.toContain('insert into');
  });

  it("keeps the HTTP filter's redacted message", async () => {
    const redacted = redactDatabaseError(failedInsert(), 'POST /owners');

    expect(redacted).toBeDefined();

    const envelope = await reportedEnvelope(redacted ?? new Error());

    expect(envelope).toContain(
      'Failed query (SQLSTATE 23505, constraint owner_name, table owners) on POST /owners',
    );
  });

  it('leaves an event of another error alone', () => {
    const event = { exception: { values: [{ type: 'Error', value: 'kept' }] } };

    expect(redactDatabaseEvent(event, new Error('kept'))).toEqual({
      exception: { values: [{ type: 'Error', value: 'kept' }] },
    });
  });
});
