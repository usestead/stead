import { once } from 'node:events';
import { createServer } from 'node:http';
import { text } from 'node:stream/consumers';

import { z } from 'zod';

export const TELEGRAM_TOKEN = '4242:test-secret';
export const TELEGRAM_BOT_ID = '4242';

const callSchema = z.object({
  offset: z.number().optional(),
  allowed_updates: z.array(z.string()).optional(),
  chat_id: z.string().optional(),
  text: z.string().optional(),
});

type Refusal = { readonly status: number; readonly body?: object };

type Call = z.infer<typeof callSchema>;

/** What a test sets of a message; the rest is a text of a private chat. */
type ScriptedMessage = {
  readonly text?: string;
  readonly chat?: { readonly id: number; readonly type: string } | string;
  readonly from?: {
    readonly id: number;
    readonly first_name: string;
    readonly last_name?: string;
  };
};

/** The updates of the bot, what it sent, and what the next requests get. */
function createState() {
  const updates: Array<{ update_id: number; message?: ScriptedMessage }> = [];
  const sent: Array<{ chatId: string; text: string }> = [];
  const polls: Array<number | undefined> = [];
  const refusals = new Map<string, Array<Refusal | 'accept'>>();

  const answer = (method: string, call: Call) => {
    if (method === 'getMe') return { id: 4242, username: 'stead_test_bot' };

    if (method === 'sendMessage') {
      sent.push({ chatId: call.chat_id ?? '', text: call.text ?? '' });

      return { message_id: sent.length };
    }

    polls.push(call.offset);
    const offset = call.offset ?? 0;
    const kept = updates.filter(({ update_id }) => update_id >= offset);
    updates.splice(0, updates.length, ...kept);

    return kept;
  };

  return { updates, sent, polls, refusals, answer };
}

type State = ReturnType<typeof createState>;

/** The status and the body of one request, as the Bot API gives them. */
function respond(state: State, url: string, body: string) {
  const [, token, method = ''] = url.split('/');

  if (token !== `bot${TELEGRAM_TOKEN}`)
    return { status: 401, body: { ok: false } };

  const refusal = state.refusals.get(method)?.shift();

  return refusal && refusal !== 'accept'
    ? { status: refusal.status, body: refusal.body ?? { ok: false } }
    : {
        status: 200,
        body: {
          ok: true,
          result: state.answer(method, callSchema.parse(JSON.parse(body))),
        },
      };
}

/**
 * A Bot API server that a test scripts. It keeps an update until a poll names
 * a higher offset, as Telegram does, and answers an empty poll at once.
 */
export async function startTelegramBotApi() {
  const state = createState();
  // Above the ids of an earlier server, whose offset the database can hold.
  let nextUpdateId = Math.floor(Date.now() / 1000);

  const server = createServer((request, response) => {
    void text(request).then((received) => {
      const { status, body } = respond(state, request.url ?? '', received);
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    });
  }).listen(0, '127.0.0.1');

  await once(server, 'listening');

  const { port } = z.object({ port: z.number() }).parse(server.address());

  const receiveUpdate = (update: State['updates'][number]) => {
    state.updates.push(update);
  };

  return {
    origin: `http://127.0.0.1:${port}`,
    /** Every message the bot sent, in order. */
    sent: state.sent,
    /** The offset of each poll, in order. */
    polls: state.polls,
    /** A message of a person in a private chat, unless `message` says more. */
    receive(accountId: number, message: ScriptedMessage = {}) {
      const update_id = nextUpdateId;
      nextUpdateId += 1;
      const from = { id: accountId, first_name: 'Ann', username: 'ann' };
      const chat = { id: accountId, type: 'private' };
      receiveUpdate({ update_id, message: { from, chat, ...message } });

      return update_id;
    },
    receiveUpdate,
    /** Refuse the next request of a method, after `accept` lets one through. */
    refuse(method: string, refusal: Refusal | 'accept') {
      state.refusals.set(method, [
        ...(state.refusals.get(method) ?? []),
        refusal,
      ]);
    },
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

export type TelegramBotApi = Awaited<ReturnType<typeof startTelegramBotApi>>;
