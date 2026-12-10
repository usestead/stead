import { isRecord, isString } from '@workspace/runtime-safety';

/**
 * Database errors without owner data, for the unexpected-exception log and
 * Sentry.
 *
 * A failed statement reaches a handler as Drizzle's `DrizzleQueryError` over
 * the postgres.js `PostgresError`. Every text they carry can hold an owner's
 * data: the statement, Drizzle's bind values (with `paramsInErrors`), the
 * driver's `detail` (`Key (name)=(…) already exists`, `Failing row contains
 * (…)`), and some driver messages (`invalid input syntax for type uuid:
 * "…"`). Nest's log prints the whole error with its own properties and cause,
 * and Sentry reports each message in the cause chain. A redacted error keeps
 * an allowlist instead: the class, the SQLSTATE, the schema identifiers the
 * driver names, and the stack frames.
 *
 * Names, not `instanceof`: Sentry's `beforeSend` uses this from the first
 * import of each process, before Drizzle or postgres.js load.
 */
const DATABASE_ERROR_NAMES = new Set(['DrizzleQueryError', 'PostgresError']);

const DRIVER_FIELDS = [
  ['code', 'SQLSTATE'],
  ['constraint_name', 'constraint'],
  ['table_name', 'table'],
  ['column_name', 'column'],
] as const;

/**
 * Errors this module made. Sentry sees the HTTP filter's redacted error, which
 * has no driver cause left to summarize, so `beforeSend` keeps its message.
 */
const REDACTED = new WeakSet<Error>();

function causeChain(error: unknown): Array<Error> {
  const chain: Array<Error> = [];

  for (
    let current: unknown = error;
    current instanceof Error && !chain.includes(current);
    current = current.cause
  ) {
    chain.push(current);
  }

  return chain;
}

/**
 * `Failed query (SQLSTATE …, constraint …)` when `error` or a cause of it is
 * a database error, otherwise nothing.
 */
export function databaseFailureSummary(error: unknown): string | undefined {
  const chain = causeChain(error);

  if (!chain.some((link) => DATABASE_ERROR_NAMES.has(link.name))) {
    return undefined;
  }

  const driver = chain.find((link) => link.name === 'PostgresError');

  const parts = DRIVER_FIELDS.flatMap(([field, label]) => {
    const value = isRecord(driver) ? driver[field] : undefined;

    return isString(value) ? [`${label} ${value}`] : [];
  });

  return parts.length === 0
    ? 'Failed query'
    : `Failed query (${parts.join(', ')})`;
}

/**
 * A fresh error to report in place of a database error: `error`'s class name
 * and stack frames, and the failure summary plus `context` (a route) as its
 * message. Nothing when `error` is no database error.
 */
export function redactDatabaseError(
  error: unknown,
  context?: string,
): Error | undefined {
  const summary = databaseFailureSummary(error);

  if (summary === undefined || !(error instanceof Error)) return undefined;

  const message = context === undefined ? summary : `${summary} on ${context}`;
  const redacted = new Error(message);
  const stack = error.stack ?? '';
  const frames = stack.indexOf('\n    at ');

  redacted.name = error.name;
  redacted.stack = `${error.name}: ${message}${frames < 0 ? '' : stack.slice(frames)}`;
  REDACTED.add(redacted);

  return redacted;
}

type ExceptionEvent = {
  exception?: { values?: Array<{ type?: string; value?: string }> };
};

/**
 * A Sentry `beforeSend` step: every exception value whose type is a
 * database error gets the failure summary of `error`, the original, as its
 * message, so neither the statement nor the driver's text is sent.
 */
export function redactDatabaseEvent<Event extends ExceptionEvent>(
  event: Event,
  error: unknown,
): Event {
  if (error instanceof Error && REDACTED.has(error)) return event;

  const values = event.exception?.values ?? [];
  const summary = databaseFailureSummary(error) ?? 'Failed query';

  for (const value of values) {
    if (value.type !== undefined && DATABASE_ERROR_NAMES.has(value.type)) {
      value.value = summary;
    }
  }

  return event;
}

/** The span attributes this module reads, as Sentry hands a streamed span. */
type ExportedSpan = {
  attributes: { 'sentry.op'?: unknown; 'sentry.status.message'?: unknown };
};

/**
 * A Sentry `beforeSendSpan` step. Sentry's postgres.js integration sets a
 * failed query's span status to the driver's message, which a streamed span
 * exports as `sentry.status.message`. A database span drops it; the SQLSTATE
 * stays in `db.response.status_code`.
 */
export function redactDatabaseSpan<Span extends ExportedSpan>(
  span: Span,
): Span {
  if (span.attributes['sentry.op'] === 'db') {
    delete span.attributes['sentry.status.message'];
  }

  return span;
}
