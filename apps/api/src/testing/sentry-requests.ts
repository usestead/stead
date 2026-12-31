import { once } from 'node:events';
import { createServer } from 'node:net';

import * as Sentry from '@sentry/nestjs';
import { fetch as undiciFetch } from 'undici';
import { z } from 'zod';

import { sentryOptions } from '../sentry-setup';

/** A socket server, because the SDK also reports the requests of an HTTP one. */
async function startServer() {
  const server = createServer((socket) => {
    socket.once('data', () => {
      socket.end(
        'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok',
      );
    });
  }).listen(0, '127.0.0.1');

  await once(server, 'listening');

  return {
    port: z.object({ port: z.number() }).parse(server.address()).port,
    close: () => server.close(),
  };
}

/**
 * Sends one request per path inside a span, under the SDK options of the
 * product, and returns everything the SDK would have sent.
 */
export async function requestsUnderSentry(
  paths: ReadonlyArray<string>,
): Promise<string> {
  const server = await startServer();
  const sent: Array<unknown> = [];

  Sentry.init({
    ...sentryOptions({ SENTRY_DSN: 'https://k@o0.ingest.sentry.io/1' }, 'main'),
    transport: () => ({
      send: (envelope) => Promise.resolve({ statusCode: sent.push(envelope) }),
      flush: () => Promise.resolve(true),
    }),
  });

  try {
    await Sentry.startSpan({ name: 'poll' }, async () => {
      for (const path of paths) {
        await undiciFetch(`http://127.0.0.1:${server.port}${path}`);
      }

      Sentry.captureException(new Error('after the requests'));
    });
  } finally {
    await Sentry.close(5000);
    server.close();
  }

  return JSON.stringify(sent);
}
