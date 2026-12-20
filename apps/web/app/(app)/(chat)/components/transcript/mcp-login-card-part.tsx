"use client";

import { KeyRoundIcon } from "lucide-react";
import { z } from "zod";

import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";

import {
  useConfirmMcpBinding,
  useConnectMcpServer,
} from "@/lib/services/mcp-oauth/owner-actions";

const cardSchema = z.object({
  serverName: z.string(),
  resourceOrigin: z.string(),
  issuerHost: z.string(),
  warning: z.string().optional(),
  action: z.enum(["connect", "confirm"]),
  confirm: z
    .object({
      resource: z.string(),
      issuer: z.string(),
      digest: z.string(),
      digestKeyId: z.string(),
    })
    .optional(),
});

/** The login card of an MCP server that needs the owner (`data-mcp-login-card`). */
export type McpLoginCard = z.infer<typeof cardSchema>;

/** The card a `data-mcp-login-card` part holds, or `null` for any other shape. */
export function parseMcpLoginCardPart(part: unknown): McpLoginCard | null {
  const parsed = z.object({ data: cardSchema }).safeParse(part);

  return parsed.success ? parsed.data.data : null;
}

function CardAction({ chatId, card }: { chatId: string; card: McpLoginCard }) {
  const connect = useConnectMcpServer();
  const confirm = useConfirmMcpBinding();
  const pending = connect.isPending || confirm.isPending;

  if (card.action === "confirm" && card.confirm !== undefined) {
    const key = card.confirm;

    return (
      <Button
        size="sm"
        disabled={pending}
        onClick={() =>
          confirm.mutate({ chatId, server: card.serverName, ...key })
        }
      >
        Confirm
      </Button>
    );
  }

  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() => connect.mutate({ chatId, server: card.serverName })}
    >
      Connect
    </Button>
  );
}

/**
 * The login card beside a Workspace entry result (add-owner-mcp-oauth D11):
 * the server, the origin that receives the token, and the host that handles
 * the login, with Connect when no grant exists or Confirm when the owner's
 * grant only needs approval for this Workspace. The model never sees it.
 */
export function McpLoginCardPart({
  chatId,
  card,
}: {
  chatId: string;
  card: McpLoginCard;
}) {
  return (
    <Alert className="my-2">
      <KeyRoundIcon />
      <AlertTitle>
        {card.action === "confirm"
          ? `Use your login for ${card.serverName} in this Workspace?`
          : `${card.serverName} needs a login`}
      </AlertTitle>
      <AlertDescription>
        <p>
          Tokens go to {card.resourceOrigin}. Login is handled by{" "}
          {card.issuerHost}.
        </p>
        {card.warning !== undefined && <p role="note">{card.warning}</p>}
      </AlertDescription>
      <AlertAction>
        <CardAction chatId={chatId} card={card} />
      </AlertAction>
    </Alert>
  );
}
