import { parse } from 'node:path';

import { nativeNodeFetchIntegration, type NodeOptions } from '@sentry/nestjs';

/** The Bot API carries the bot token in the path: `/bot<id>:<secret>/`. */
const BOT_TOKEN_IN_PATH = /\/bot\d+(?::|%3A)/iu;

/** What instrument.ts hands over: the process's environment and the SDK. */
export type SentrySetup = {
  readonly env: NodeJS.ProcessEnv;
  /** `process.argv[1]`: the entrypoint script, `main` or `worker`. */
  readonly entrypoint: string | undefined;
  readonly loadEnvFile: (options: { path: string; quiet: boolean }) => void;
  readonly init: (options: NodeOptions) => void;
};

/**
 * Loads `.env.local` (ConfigModule reads it only once Nest boots, which is
 * too late for the SDK; dotenv never overrides a variable the process already
 * has), widens the libuv pool, then starts Sentry when `SENTRY_DSN` is set.
 */
export function setUpSentry(setup: SentrySetup): void {
  setup.loadEnvFile({ path: '.env.local', quiet: true });
  // Node runs file, DNS, and crypto work on the libuv pool, and the pool takes
  // its width at its first use — which `Sentry.init` performs. A grep walk
  // reads eight files at once, so sixteen threads are set here, before init,
  // and an operator's own value (from the shell or `.env.local`) stays.
  setup.env.UV_THREADPOOL_SIZE ??= '16';
  const options = sentryOptions(setup.env, setup.entrypoint);

  if (options !== undefined) setup.init(options);
}

/** The SDK options for this process, or nothing without a DSN. */
export function sentryOptions(
  env: NodeJS.ProcessEnv,
  entrypoint: string | undefined,
): NodeOptions | undefined {
  const dsn = env.SENTRY_DSN;

  if (!dsn) return undefined;

  const process =
    entrypoint !== undefined && parse(entrypoint).name === 'worker'
      ? 'worker'
      : 'api';

  return {
    dsn,
    environment: env.SENTRY_ENVIRONMENT || 'local',
    // `SENTRY_RELEASE` is read by the SDK itself.
    // Each trace is kept, but for the polls of a Telegram bot: a bot that is
    // idle makes one about every eight seconds. A poll handles each update in a
    // trace of its own.
    tracesSampler: ({ name, inheritOrSampleWith }) =>
      name === 'process telegram-polls' ? 0 : inheritOrSampleWith(1),
    initialScope: { tags: { 'stead.process': process } },
    // Outgoing requests reach model providers, MCP servers, and arbitrary web
    // reads; none of them get trace headers. Hops Stead owns (pg-boss jobs,
    // Machine requests) carry the trace explicitly instead.
    tracePropagationTargets: [],
    // `pg` serves only pg-boss, whose timers keep the boot trace's context:
    // its polling and maintenance queries would pile up under that one trace
    // forever. Queue work is traced by the queue spans instead; application
    // queries go through postgres.js, which stays instrumented.
    // A span and a breadcrumb of an outgoing request keep its path, so a request
    // with a token in its path gets neither.
    integrations: (defaults) => [
      ...defaults.filter(
        ({ name }) => name !== 'Postgres' && name !== 'NodeFetch',
      ),
      nativeNodeFetchIntegration({
        ignoreOutgoingRequests: (url) => BOT_TOKEN_IN_PATH.test(url),
      }),
    ],
    // Request and stored data belong to their owners and may hold secrets, so
    // only structural data leaves the process. The one exception is model
    // traffic: agent tracing and its conversation transcripts need prompts,
    // responses, and tool calls, and model context never carries a resolved
    // secret. Tool output can still echo whatever a host command printed.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      genAI: { inputs: true, outputs: true },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
  };
}
