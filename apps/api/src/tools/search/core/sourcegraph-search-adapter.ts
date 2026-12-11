import { z } from 'zod';

const MAX_EVENTS = 2000;
const MAX_BYTES = 2_000_000;
const MAX_MATCHES = 100;
const DEFAULT_TIMEOUT_MS = 15_000;

export type SourcegraphLimits = {
  readonly maxEvents?: number;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
  readonly maxMatches?: number;
};

export type SourcegraphPassage = {
  readonly locator: string;
  readonly content: string;
  readonly matches: ReadonlyArray<number>;
};

export type SourcegraphOutcome =
  | 'answered'
  | 'empty'
  | 'rate_limit'
  | 'unavailable';

export type SourcegraphResult = {
  readonly outcome: SourcegraphOutcome;
  readonly passages: ReadonlyArray<SourcegraphPassage>;
  readonly alerts: ReadonlyArray<string>;
  readonly coverage?: 'complete_over_indexed_corpus';
  readonly reason?: string;
};

/** Query Sourcegraph for one public GitHub repository scope. */
export async function searchSourcegraph(
  scope: string,
  query: string,
  options: {
    readonly baseUrl?: string;
    readonly token?: string;
    readonly fetch?: typeof fetch;
    readonly limits?: SourcegraphLimits;
  } = {},
): Promise<SourcegraphResult> {
  const target = parseGithubScope(scope);

  if (!target || query.trim() === '')
    return unavailable('invalid_scope_or_query');

  const limits = options.limits ?? {};
  const timeoutMs = limits.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await (options.fetch ?? fetch)(
      buildSearchUrl(target, query, options, timeoutMs),
      {
        headers: requestHeaders(options.token),
        signal: controller.signal,
      },
    );

    return await interpretResponse(response, limits);
  } catch (error) {
    return unavailable(
      controller.signal.aborted
        ? 'deadline'
        : error instanceof Error
          ? error.message
          : 'request_failed',
    );
  } finally {
    clearTimeout(timer);
  }
}

function buildSearchUrl(
  target: { owner: string; repo: string },
  query: string,
  options: {
    readonly baseUrl?: string;
    readonly limits?: SourcegraphLimits;
  },
  timeoutMs: number,
): URL {
  const endpoint = new URL(
    '/.api/search/stream',
    options.baseUrl ?? 'https://sourcegraph.com',
  );

  const limit = options.limits?.maxMatches ?? 20;
  const searchQuery = `repo:^github\\.com/${escapeRegex(target.owner)}/${escapeRegex(target.repo)}$ ${query} count:${Math.max(1, Math.min(MAX_MATCHES, limit))} timeout:${Math.max(1, Math.floor(timeoutMs / 1000))}s`;

  endpoint.searchParams.set('q', searchQuery);
  endpoint.searchParams.set('v', 'V3');

  return endpoint;
}

function requestHeaders(token: string | undefined): Headers {
  const headers = new Headers({ Accept: 'text/event-stream' });

  if (token) headers.set('Authorization', `token ${token}`);

  return headers;
}

async function interpretResponse(
  response: Response,
  limits: SourcegraphLimits,
): Promise<SourcegraphResult> {
  if (response.status === 429) return unavailable('http_429', 'rate_limit');

  if (!response.ok || !response.body)
    return unavailable(`http_${response.status}`);

  const parsed = await readStream(response.body, {
    maxEvents: limits.maxEvents ?? MAX_EVENTS,
    maxBytes: limits.maxBytes ?? MAX_BYTES,
    maxMatches: limits.maxMatches ?? MAX_MATCHES,
  });

  if (parsed.limited || !parsed.completed)
    return {
      outcome: 'unavailable',
      passages: parsed.passages,
      alerts: parsed.alerts,
      reason: parsed.limited ? 'stream_bound_reached' : 'stream_incomplete',
    };

  if (parsed.backendUnavailable && parsed.passages.length === 0)
    return {
      outcome: 'unavailable',
      passages: [],
      alerts: parsed.alerts,
      reason: 'backend_unavailable',
    };

  const result: SourcegraphResult = {
    outcome: parsed.passages.length ? 'answered' : 'empty',
    passages: parsed.passages,
    alerts: parsed.alerts,
  };

  if (parsed.alerts.length === 0)
    return { ...result, coverage: 'complete_over_indexed_corpus' };

  return result;
}

function unavailable(
  reason: string,
  outcome: SourcegraphOutcome = 'unavailable',
): SourcegraphResult {
  return { outcome, passages: [], alerts: [], reason };
}

export function parseGithubScope(
  scope: string,
): { owner: string; repo: string } | undefined {
  try {
    const url = new URL(scope);

    const match =
      /^\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})\/?$/u.exec(
        url.pathname,
      );

    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'github.com' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !match
    )
      return undefined;

    return { owner: match[1], repo: match[2] };
  } catch {
    return undefined;
  }
}

const AlertSchema = z.object({ title: z.string() });

const SkippedSchema = z.object({
  severity: z.string().optional(),
  title: z.string().optional(),
});

const ProgressSchema = z.object({
  done: z.boolean().optional(),
  skipped: z.array(SkippedSchema).optional(),
});

const LineMatchSchema = z.object({
  lineNumber: z.number().int().positive(),
  line: z.string(),
});

const ContentMatchSchema = z.object({
  type: z.literal('content'),
  repository: z.string(),
  path: z.string(),
  commit: z.string(),
  lineMatches: z.array(LineMatchSchema),
});

type ContentMatch = z.infer<typeof ContentMatchSchema>;

type EventProgress = { buffer: string; events: number };

type StreamState = {
  passages: Array<SourcegraphPassage>;
  alerts: Array<string>;
  limited: boolean;
  completed: boolean;
  backendUnavailable: boolean;
};

async function readStream(
  body: ReadableStream<Uint8Array>,
  bounds: { maxEvents: number; maxBytes: number; maxMatches: number },
): Promise<StreamState> {
  const reader = body.getReader();
  const decoder = new TextDecoder();

  const state: StreamState = {
    passages: [],
    alerts: [],
    limited: false,
    completed: false,
    backendUnavailable: false,
  };

  let bytes = 0;
  let events = 0;
  let buffer = '';

  try {
    while (!state.limited && state.passages.length < bounds.maxMatches) {
      const chunk = await reader.read();

      if (chunk.done) break;

      bytes += chunk.value.byteLength;

      if (bytes > bounds.maxBytes) {
        state.limited = true;
        break;
      }

      buffer += decoder
        .decode(chunk.value, { stream: true })
        .replaceAll('\r\n', '\n');
      ({ buffer, events } = consumeEvents(buffer, events, bounds, state));
    }
  } finally {
    if (state.limited || state.passages.length >= bounds.maxMatches)
      await reader.cancel();

    reader.releaseLock();
  }

  return state;
}

function consumeEvents(
  buffer: string,
  events: number,
  bounds: { maxEvents: number; maxBytes: number; maxMatches: number },
  state: StreamState,
): EventProgress {
  let separator = buffer.indexOf('\n\n');

  while (
    separator >= 0 &&
    !state.limited &&
    state.passages.length < bounds.maxMatches
  ) {
    const block = buffer.slice(0, separator).replaceAll('\r', '');
    buffer = buffer.slice(separator + 2);
    events += 1;

    if (events > bounds.maxEvents) {
      state.limited = true;
      break;
    }

    processEvent(parseEvent(block), state, bounds.maxMatches);
    separator = buffer.indexOf('\n\n');
  }

  return { buffer, events };
}

function processEvent(
  event: { name: string; data: string } | undefined,
  state: StreamState,
  maxMatches: number,
): void {
  if (!event) return;

  if (event.name === 'alert') processAlert(event.data, state);

  if (event.name === 'progress') processProgress(event.data, state);

  if (event.name === 'matches') processMatches(event.data, state, maxMatches);
}

function processAlert(data: string, state: StreamState): void {
  const parsed = parseJson(data, AlertSchema);

  if (parsed) state.alerts.push(parsed.title);
}

function processProgress(data: string, state: StreamState): void {
  const progress = parseJson(data, ProgressSchema);

  if (!progress) return;

  if (progress.done) state.completed = true;

  for (const skipped of progress.skipped ?? []) {
    if (skipped.severity !== 'warn') continue;

    state.backendUnavailable = true;

    if (skipped.title) state.alerts.push(skipped.title);
  }
}

function processMatches(
  data: string,
  state: StreamState,
  maxMatches: number,
): void {
  const matches = parseJson(data, z.array(ContentMatchSchema));

  if (!matches) return;

  for (const match of matches) {
    const passage = toPassage(match);

    if (passage) state.passages.push(passage);

    if (state.passages.length >= maxMatches) break;
  }
}

function parseEvent(block: string): { name: string; data: string } | undefined {
  let name = 'message';
  const data: Array<string> = [];

  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }

  return data.length ? { name, data: data.join('\n') } : undefined;
}

function parseJson<T>(value: string, schema: z.ZodType<T>): T | undefined {
  try {
    return schema.parse(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function toPassage(match: ContentMatch): SourcegraphPassage | undefined {
  if (!/^[0-9a-f]{40}$/iu.test(match.commit)) return undefined;

  const repo = /^github\.com\/([^/]+)\/([^/]+)$/iu.exec(match.repository);

  if (
    !repo ||
    !match.path ||
    match.path.startsWith('/') ||
    match.path.split('/').some((part) => part === '..')
  )
    return undefined;

  const sorted = [...match.lineMatches].sort(
    (a, b) => a.lineNumber - b.lineNumber,
  );

  const first = sorted[0]?.lineNumber;
  const last = sorted.at(-1)?.lineNumber;

  if (first === undefined || last === undefined) return undefined;

  const content = sorted
    .map((line) => `${line.lineNumber}: ${line.line}`)
    .join('\n');

  const path = match.path.split('/').map(encodeURIComponent).join('/');

  return {
    locator: `https://github.com/${repo[1]}/${repo[2]}/blob/${match.commit}/${path}#L${first}-L${last}`,
    content,
    matches: sorted.map((line) => line.lineNumber),
  };
}

function escapeRegex(value: string): string {
  return value.replaceAll(/[\\.^$|?*+()[{]/gu, String.raw`\$&`);
}
