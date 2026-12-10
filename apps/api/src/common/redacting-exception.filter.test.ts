import { ConflictException } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { SentryGlobalFilter } from '@sentry/nestjs/setup';
import { DrizzleQueryError } from 'drizzle-orm';
import postgres from 'postgres';

import { RedactingExceptionFilter } from './redacting-exception.filter';

function failedQuery(): DrizzleQueryError {
  const driver = Object.assign(
    new postgres.PostgresError('invalid input syntax for type uuid: "x"'),
    { code: '22P02' },
  );

  return new DrizzleQueryError('select $1::uuid', ['x'], driver);
}

/** The request fields the filter reads. */
type RouteRequest = { method: string; route?: { path: string } };

function httpHost(request: RouteRequest): ExecutionContextHost {
  return new ExecutionContextHost([request, {}]);
}

describe('RedactingExceptionFilter', () => {
  const delegated = vi
    .spyOn(SentryGlobalFilter.prototype, 'catch')
    .mockImplementation(() => undefined);

  const filter = new RedactingExceptionFilter();

  function handed(): Parameters<SentryGlobalFilter['catch']>[0] {
    return delegated.mock.lastCall?.[0];
  }

  beforeEach(() => delegated.mockClear());

  it('hands Sentry a redacted error named with the route pattern', () => {
    filter.catch(
      failedQuery(),
      httpHost({ method: 'GET', route: { path: '/chats/:id' } }),
    );

    expect(handed()).toMatchObject({
      name: 'DrizzleQueryError',
      message: 'Failed query (SQLSTATE 22P02) on GET /chats/:id',
    });
  });

  it('names only the method when no route matched', () => {
    filter.catch(failedQuery(), httpHost({ method: 'POST' }));

    expect(handed()).toMatchObject({
      message: 'Failed query (SQLSTATE 22P02) on POST',
    });
  });

  it('names no route outside HTTP', () => {
    const host = httpHost({ method: 'GET' });

    host.setType('ws');
    filter.catch(failedQuery(), host);

    expect(handed()).toMatchObject({
      message: 'Failed query (SQLSTATE 22P02)',
    });
  });

  it('passes any other error through as it is', () => {
    const other = new TypeError('plain failure');

    filter.catch(other, httpHost({ method: 'GET' }));

    expect(handed()).toBe(other);
  });

  it('passes an HttpException through even with a database cause', () => {
    const answer = new ConflictException('taken', { cause: failedQuery() });

    filter.catch(answer, httpHost({ method: 'GET' }));

    expect(handed()).toBe(answer);
  });
});
