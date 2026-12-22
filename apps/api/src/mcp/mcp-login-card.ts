import { isRecord } from '@workspace/runtime-safety';
import { z } from 'zod';

/**
 * The login card of an owner-scoped MCP server in `auth` (add-owner-mcp-oauth
 * D11): what the owner sees beside a Workspace entry result, and what Connect
 * or Confirm sends back. It is a display-only part: no model request,
 * compaction input, search projection, recall, public share, or shared fork
 * carries it.
 */
export type McpLoginCard = WorkspaceLoginCard | DeclaredLoginCard;

/** The card of a Workspace entry: Connect or Confirm in the Chat. */
export type WorkspaceLoginCard = Readonly<{
  serverName: string;
  resourceOrigin: string;
  issuerHost: string;
  /** "Login is handled by <issuer host>, not <resource host>" when the registrable domains differ. */
  warning?: string;
  action: 'connect' | 'confirm';
  /**
   * Confirm only: the grant key and the definition digest with its key id,
   * which the confirm request names again so the API can refuse a changed
   * entry.
   */
  confirm?: Readonly<{
    /** The Workspace root the card was shown for. */
    root: string;
    resource: string;
    issuer: string;
    digest: string;
    digestKeyId: string;
  }>;
}>;

/**
 * The card of an owner-declared server in `auth` (L4): the name only. The web
 * client links it to Connect in Settings, so the stored part holds no URL.
 */
export type DeclaredLoginCard = Readonly<{
  serverName: string;
  action: 'settings';
}>;

const workspaceCardSchema = z.strictObject({
  serverName: z.string(),
  resourceOrigin: z.string(),
  issuerHost: z.string(),
  warning: z.string().optional(),
  action: z.enum(['connect', 'confirm']),
  confirm: z
    .strictObject({
      root: z.string(),
      resource: z.string(),
      issuer: z.string(),
      digest: z.string(),
      digestKeyId: z.string(),
    })
    .optional(),
});

const cardSchema = z.union([
  workspaceCardSchema,
  z.strictObject({ serverName: z.string(), action: z.literal('settings') }),
]);

/** A stored or streamed card, or `undefined` for anything else. */
export function parseMcpLoginCard(value: unknown): McpLoginCard | undefined {
  const parsed = cardSchema.safeParse(value);

  return parsed.success ? parsed.data : undefined;
}

/** The display-only reply part that holds one card. */
export type McpLoginCardPart = {
  type: 'data-mcp-login-card';
  data: McpLoginCard;
};

/** What makes two cards of one server the same notice: the action, and for Confirm the digest and its key id. */
export function sameLoginAction(
  left: McpLoginCard,
  right: McpLoginCard,
): boolean {
  const leftConfirm = 'confirm' in left ? left.confirm : undefined;
  const rightConfirm = 'confirm' in right ? right.confirm : undefined;

  return (
    left.action === right.action &&
    leftConfirm?.digest === rightConfirm?.digest &&
    leftConfirm?.digestKeyId === rightConfirm?.digestKeyId
  );
}

/** The server a stored part is the login card of, or `undefined` for any other part. */
// eslint-disable-next-line anti-slop/no-unknown-parameters -- a stored jsonb part; the schema validates it.
export function loginCardServer(part: unknown): string | undefined {
  if (!isRecord(part) || part['type'] !== 'data-mcp-login-card') {
    return undefined;
  }

  return parseMcpLoginCard(part['data'])?.serverName;
}

/**
 * A reply holds at most one card for each server (M1): the last one wins, so
 * a card added again replaces a kept card with a stale action or digest.
 */
export function oneLoginCardPerServer<Part>(
  parts: ReadonlyArray<Part>,
): Array<Part> {
  const last = new Map<string, number>();

  parts.forEach((part, index) => {
    const server = loginCardServer(part);

    if (server !== undefined) last.set(server, index);
  });

  return parts.filter((part, index) => {
    const server = loginCardServer(part);

    return server === undefined || last.get(server) === index;
  });
}
