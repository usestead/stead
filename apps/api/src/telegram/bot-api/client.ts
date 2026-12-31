import { z } from 'zod';

import type { WebAdapterIo, WebFetchFailure } from '../../web/web-adapters';

/** Below the header limit of the transport, which would end a longer wait. */
const POLL_WAIT_SECONDS = 7;
const UPDATES_PER_POLL = 20;

/** Why a request failed. It is safe to log: it holds no URL and no text. */
export type TelegramFailure = {
  readonly kind:
    | 'unauthorized'
    /** The account blocked the bot, or never started it. */
    | 'forbidden'
    /** Another reader or a webhook takes the updates of this bot. */
    | 'conflict'
    | 'rate_limit'
    | 'refused'
    | 'malformed'
    | 'unreachable';
  /** How long Telegram asks to wait. */
  readonly retryAfterSeconds?: number;
};

export type TelegramResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: TelegramFailure };

const id = z.number().int();

const messageSchema = z.object({
  from: z
    .object({
      id,
      first_name: z.string().optional(),
      last_name: z.string().optional(),
      username: z.string().optional(),
    })
    .optional(),
  chat: z.object({ id, type: z.string() }),
  text: z.string().optional(),
});

/**
 * An update whose message does not parse still has its id, so the poller can
 * move past it.
 */
const updateSchema = z.object({
  update_id: id,
  message: z
    .unknown()
    .optional()
    .transform((value) => messageSchema.safeParse(value).data),
});

export type TelegramMessage = z.infer<typeof messageSchema>;

export type TelegramUpdate = z.infer<typeof updateSchema>;

/** The JSON value of a body. A body that is no JSON fails the parse. */
const jsonText: z.ZodType<unknown> = z.string().transform((text, context) => {
  try {
    return z.json().parse(JSON.parse(text));
  } catch {
    context.addIssue({ code: 'custom', message: 'no JSON' });

    return z.NEVER;
  }
});

const refusalSchema = jsonText.pipe(
  z.object({
    parameters: z.object({ retry_after: z.number().nonnegative() }),
  }),
);

export type TelegramClient = {
  /** The username of the bot. */
  readonly getUsername: () => Promise<TelegramResult<string>>;
  /** The next updates, after a wait when there is none. */
  readonly getUpdates: (
    offset: number | null,
  ) => Promise<TelegramResult<ReadonlyArray<TelegramUpdate>>>;
  readonly sendMessage: (
    chatId: string,
    text: string,
  ) => Promise<TelegramResult<unknown>>;
};

type Call = <T>(
  method: string,
  parameters: z.util.JSONType,
  result: z.ZodType<T>,
) => Promise<TelegramResult<T>>;

/**
 * The Bot API over a request function that admits and pins each address. The
 * token is part of the URL, so this is the only place that builds one, and a
 * failure of the transport leaves here without its text.
 */
function createCall(
  { token, apiOrigin }: { readonly token: string; readonly apiOrigin: string },
  request: WebAdapterIo['fetch'],
): Call {
  const base = `${apiOrigin}/bot${token.split(':').map(encodeURIComponent).join(':')}`;

  return async (method, parameters, result) => {
    const response = await request(`${base}/${method}`, {
      accept: 'application/json',
      errorBody: true,
      body: {
        contentType: 'application/json',
        text: JSON.stringify(parameters),
      },
    });

    if ('type' in response) return { ok: false, failure: failureOf(response) };

    const parsed = jsonText.pipe(z.object({ result })).safeParse(response.body);

    return parsed.success
      ? { ok: true, value: parsed.data.result }
      : { ok: false, failure: { kind: 'malformed' } };
  };
}

export function createTelegramClient(
  bot: { readonly token: string; readonly apiOrigin: string },
  request: WebAdapterIo['fetch'],
): TelegramClient {
  const call = createCall(bot, request);

  return {
    getUsername: async () => {
      const me = await call('getMe', {}, z.object({ username: z.string() }));

      return me.ok ? { ok: true, value: me.value.username } : me;
    },
    getUpdates: (offset) =>
      call(
        'getUpdates',
        {
          ...(offset !== null && { offset }),
          limit: UPDATES_PER_POLL,
          timeout: POLL_WAIT_SECONDS,
          allowed_updates: ['message'],
        },
        z.array(updateSchema),
      ),
    sendMessage: (chatId, text) =>
      call(
        'sendMessage',
        {
          chat_id: chatId,
          text,
          link_preview_options: { is_disabled: true },
        },
        z.unknown(),
      ),
  };
}

const KIND_BY_STATUS = new Map<number, TelegramFailure['kind']>([
  [401, 'unauthorized'],
  // A token of the wrong form names no bot.
  [404, 'unauthorized'],
  [403, 'forbidden'],
  [409, 'conflict'],
  [429, 'rate_limit'],
]);

function failureOf({ httpStatus, body }: WebFetchFailure): TelegramFailure {
  if (httpStatus === undefined) return { kind: 'unreachable' };

  const kind = KIND_BY_STATUS.get(httpStatus) ?? 'refused';
  const refusal = refusalSchema.safeParse(body);

  return refusal.success
    ? { kind, retryAfterSeconds: refusal.data.parameters.retry_after }
    : { kind };
}
