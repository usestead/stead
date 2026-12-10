import { type ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { SentryGlobalFilter } from '@sentry/nestjs/setup';
import { isRecord, isString } from '@workspace/runtime-safety';

import { redactDatabaseError } from './database-error-redaction';

/**
 * The installation's exception filter. Sentry's filter reports an unexpected
 * error and then answers as Nest's own filter does, logging the error under
 * `ExceptionsHandler`; this one hands it a database error already redacted
 * (`database-error-redaction.ts`), with the route pattern added, so neither
 * the log line nor the report carries a statement or an owner's value.
 */
@Catch()
export class RedactingExceptionFilter extends SentryGlobalFilter {
  override catch(error: unknown, host: ArgumentsHost): void {
    // An HttpException is an answer, neither logged nor reported, even when
    // a database error is its cause.
    const reported =
      error instanceof HttpException
        ? error
        : (redactDatabaseError(error, routeOf(host)) ?? error);

    super.catch(reported, host);
  }
}

/** `METHOD /pattern/:param` of an HTTP request; never its concrete URL. */
function routeOf(host: ArgumentsHost): string | undefined {
  if (host.getType() !== 'http') return undefined;

  const request: unknown = host.switchToHttp().getRequest();

  if (!isRecord(request) || !isString(request['method'])) return undefined;

  const route = request['route'];
  const path = isRecord(route) ? route['path'] : undefined;

  return isString(path) ? `${request['method']} ${path}` : request['method'];
}
