/**
 * Everything a spec or the Playwright config needs to address the e2e API and
 * the mock model server, with no side effects on import.
 *
 * `model-server.ts` starts listening when imported, so a spec must never import
 * it; the prompt markers it matches on, and the hold control protocol it
 * serves, live here instead. Both sides import this file, so a marker or a
 * route cannot drift between the server and the tests that drive it.
 */

import { expect } from "@playwright/test";

export function readPort(name: string, fallback: string): string {
  const value = process.env[name] ?? fallback;
  const port = Number(value);

  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${name} must be a TCP port number`);
  }

  return String(port);
}

export const E2E_API_PORT = readPort("E2E_API_PORT", "4301");
export const E2E_MODEL_PORT = readPort("E2E_MODEL_PORT", "4303");

// The same URL the production web build is compiled against
// (playwright.config.ts), so a shell that exports NEXT_PUBLIC_API_URL cannot
// point the specs and the browser at different APIs.
export const E2E_API_URL = `http://localhost:${E2E_API_PORT}`;
export const MODEL_URL = `http://localhost:${E2E_MODEL_PORT}`;

// Prompt markers the model server matches on. A spec writes them into the
// prompt it sends; the server selects its scripted scenario from them.
export const HOLD_PROMPT_PREFIX = "HOLD:";
export const BACKGROUND_JOB_TOKEN_PREFIX = "BACKGROUND_JOB_TOKEN:";
export const FAIL_AFTER_TOOL_MARKER = "FAIL_AFTER_TOOL";

export const CONVERSATION_PROMPT_MARKER = "episodic provenance e2e";
export const CONVERSATION_SEARCH_QUERY = "E2E_EPISODIC_SOURCE_MARKER";

export const BASH_PROMPT_MARKER = "host bash output fidelity e2e";
export const BASH_OUTPUT_PATH = "/tmp/stead-e2e-bash-output";

export const CHAT_SEND_PREFIX = "E2E_CHAT_SEND:";
export const CHAT_MESSAGE_PREFIX = "E2E_CHAT_MESSAGE:";
export const TASK_PREFIX = "E2E_TASK:";

export const PERMISSION_PROMPT_MARKER = "permission rejection e2e";

export const REPORT_PROMPT_MARKER = "assistant report e2e";

export const REPORT_DESCRIPTION =
  "`read` refused /srv/app/notes.md. Expected its content, got not_found. See [open](https://example.com) <b>now</b>.";

export const STDIO_PROMPT_MARKER = "local stdio fixture evidence";

export const MCP_PROMPT_MARKER =
  "current deterministic operator MCP fixture evidence";

export const KNOWLEDGE_PROMPT_MARKER = "knowledge fixture";
export const KNOWLEDGE_CHANGED_MARKER = "knowledge changed fixture";
export const KNOWLEDGE_LONG_PATH = "notes/long-note.md";
export const KNOWLEDGE_PAGED_QUERY = "KNOWLEDGE_E2E_PAGED";
export const KNOWLEDGE_PAGED_MARKER = "paged literal passages";

export const KNOWLEDGE_LOCATOR_PROMPT_MARKER =
  "knowledge locator passthrough e2e";

export const KNOWLEDGE_LOCATOR_QUERY = "KNOWLEDGE_LOCATOR_E2E_MARKER";

/** A prompt the model server holds open until {@link releaseHold}. */
export function holdPrompt(token: string, text: string): string {
  return `${HOLD_PROMPT_PREFIX}${token} ${text}`;
}

/** The locator of a Chat, as `write` takes it. */
export function chatLocator(chatId: string): string {
  return `chat://${chatId}`;
}

/** The hold of the Run that the message with these `rounds` starts. */
export function chatMessageHold(token: string, rounds: number): string {
  return `${token}-${rounds}`;
}

/**
 * The body of a scripted Chat-to-Chat message. The Run that it starts is held.
 * It writes back while `rounds` is above 0, and else only answers.
 */
export function chatMessageBody(token: string, rounds: number): string {
  return `${CHAT_MESSAGE_PREFIX}${rounds}:${token} ${HOLD_PROMPT_PREFIX}${chatMessageHold(token, rounds)}`;
}

/** An owner prompt whose Run writes {@link chatMessageBody} to that Chat,
 *  `writes` times. Each write is one step of that Run. */
export function chatSendPrompt(
  recipientId: string,
  token: string,
  { rounds, writes = 1 }: { rounds: number; writes?: number },
): string {
  return `${CHAT_SEND_PREFIX}${recipientId}:${rounds}:${writes}:${token}`;
}

/** An owner prompt whose Run delegates {@link chatMessageBody} to a subagent
 *  titled {@link subagentTitle}, whose Run is held. */
export function taskPrompt(token: string): string {
  return `${TASK_PREFIX}${token}`;
}

export function subagentTitle(token: string): string {
  return `Subtask ${token.slice(0, 8)}`;
}

/** The final replies of a scripted Chat-to-Chat Run. A fallback relay carries
 *  one into the prompt of another Chat, so none holds a prompt marker. */
export const CHAT_REPLIES = {
  answered: "Chat message answered",
  sent: "Chat message sent",
  refused: "Chat message refused by the chain limit",
  failed: "Chat message not sent",
  delegated: "Task delegated",
} as const;

export type HoldStatus = {
  arrived: boolean;
  closed: boolean;
  /** The raw completion request body, once the held request has arrived. */
  requestBody?: string;
};

function isHoldStatus(value: unknown): value is HoldStatus {
  return (
    value !== null &&
    typeof value === "object" &&
    "arrived" in value &&
    typeof value.arrived === "boolean" &&
    "closed" in value &&
    typeof value.closed === "boolean" &&
    (!("requestBody" in value) ||
      value.requestBody === undefined ||
      typeof value.requestBody === "string")
  );
}

export async function holdStatus(token: string): Promise<HoldStatus> {
  const response = await fetch(`${MODEL_URL}/hold/${token}`);

  if (!response.ok) {
    throw new Error(`hold status ${token}: HTTP ${response.status}`);
  }

  const body: unknown = await response.json();

  if (!isHoldStatus(body)) {
    throw new Error(`hold status ${token} malformed: ${JSON.stringify(body)}`);
  }

  return body;
}

export async function releaseHold(token: string): Promise<void> {
  const response = await fetch(`${MODEL_URL}/hold/${token}/release`, {
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(`hold release ${token}: HTTP ${response.status}`);
  }
}

/** Poll until the held model request has reached the server. */
export async function waitForHoldArrival(token: string): Promise<void> {
  await expect
    .poll(async () => (await holdStatus(token)).arrived, { timeout: 30_000 })
    .toBe(true);
}
