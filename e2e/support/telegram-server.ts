/**
 * Deterministic Telegram Bot API for browser E2E.
 *
 * The API polls it with the production client. A spec plays the person in
 * Telegram through the control routes: `POST /control/messages` sends a text
 * to the bot, and `GET /control/messages?account=<id>` lists what the bot sent.
 */

import { EventEmitter, once } from "node:events";
import http, { type IncomingMessage } from "node:http";

import {
  E2E_TELEGRAM_PORT,
  TELEGRAM_BOT_USERNAME,
} from "./model-server-client";

type Update = {
  update_id: number;
  message: {
    from: { id: number; first_name: string; username: string };
    chat: { id: number; type: "private" };
    text: string;
  };
};

const updates: Array<Update> = [];
const sent: Array<{ account: string; text: string }> = [];
const arrivals = new EventEmitter();
let nextUpdateId = Math.floor(Date.now() / 1000);

type Call = {
  offset?: number;
  timeout?: number;
  chat_id?: string;
  account?: number;
  text?: string;
};

async function readCall(request: IncomingMessage): Promise<Call> {
  let body = "";

  request.setEncoding("utf8");

  for await (const chunk of request) body += String(chunk);

  // SAFETY: only the API under test and the specs call this fixture.
  return body === "" ? {} : (JSON.parse(body) as Call);
}

function receive({ account = 0, text = "" }: Call): void {
  updates.push({
    update_id: nextUpdateId,
    message: {
      from: { id: account, first_name: "Ann", username: "ann" },
      chat: { id: account, type: "private" },
      text,
    },
  });
  nextUpdateId += 1;
  arrivals.emit("update");
}

/** Telegram holds an empty poll until an update comes or its time ends. */
async function getUpdates({ offset = 0, timeout = 0 }: Call) {
  const kept = updates.filter(({ update_id }) => update_id >= offset);
  updates.splice(0, updates.length, ...kept);

  if (kept.length === 0) {
    await once(arrivals, "update", {
      signal: AbortSignal.timeout(timeout * 1000),
    }).catch(() => undefined);
  }

  return [...updates];
}

/** The result of one Bot API method. */
function callMethod(method: string, call: Call) {
  if (method === "getMe") return { id: 1, username: TELEGRAM_BOT_USERNAME };

  if (method === "sendMessage") {
    sent.push({ account: call.chat_id ?? "", text: call.text ?? "" });

    return {};
  }

  return getUpdates(call);
}

async function handle(request: IncomingMessage) {
  const url = new URL(request.url ?? "/", "http://localhost");

  if (url.pathname === "/ready") return {};

  if (url.pathname === "/control/messages") {
    if (request.method === "POST") {
      receive(await readCall(request));

      return {};
    }

    const reader = url.searchParams.get("account");

    return sent.flatMap(({ account, text }) =>
      account === reader ? [text] : [],
    );
  }

  const method = url.pathname.split("/").at(-1) ?? "";

  return {
    ok: true,
    result: await callMethod(method, await readCall(request)),
  };
}

http
  .createServer((request, response) => {
    void handle(request).then((body) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    });
  })
  .listen(Number(E2E_TELEGRAM_PORT));
