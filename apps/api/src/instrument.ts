/**
 * Sentry initialization for both entrypoints (main.ts and worker.ts). It must
 * be their first import: the SDK instruments modules (http, postgres.js, the
 * AI SDK) as they load, so anything required earlier goes untraced.
 */
import { config } from 'dotenv';
import * as Sentry from '@sentry/nestjs';

import { installAiSdkWarningLogger } from './ai-sdk-warnings';
import {
  redactDatabaseEvent,
  redactDatabaseSpan,
} from './common/database-error-redaction';
import { setUpSentry } from './sentry-setup';

setUpSentry({
  env: process.env,
  entrypoint: process.argv[1],
  loadEnvFile: config,
  // A database error's statement and driver text never leave the process in
  // any report (the HTTP filter's, a queue job's, or an unhandled
  // rejection's) or in a failed query's span status.
  init: (options) =>
    Sentry.init({
      ...options,
      beforeSend: (event, hint) =>
        redactDatabaseEvent(event, hint.originalException),
      beforeSendSpan: redactDatabaseSpan,
    }),
});

// Redacts reasoning metadata from adapter warnings before any model call runs
// (see the module: the SDK's default logger prints the whole skipped part).
installAiSdkWarningLogger();
