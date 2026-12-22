import { z } from 'zod';

/**
 * The login card of an owner-scoped MCP server in `auth` (add-owner-mcp-oauth
 * D11): what the owner sees beside a Workspace entry result, and what Connect
 * or Confirm sends back. It is a display-only part: no model request,
 * compaction input, search projection, recall, public share, or shared fork
 * carries it.
 */
export type McpLoginCard = Readonly<{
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

const cardSchema = z.strictObject({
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
