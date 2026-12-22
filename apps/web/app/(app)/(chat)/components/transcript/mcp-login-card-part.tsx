"use client";

import { KeyRoundIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { z } from "zod";

import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert";
import { Button, buttonVariants } from "@workspace/ui/components/button";

import type { OwnerMcpConnectResponse } from "@/lib/api/generated/models/ownerMcpConnectResponse";
import {
  openLogin,
  useConfirmMcpBinding,
  useConnectMcpServer,
} from "@/lib/services/mcp-oauth/owner-actions";

const workspaceCardSchema = z.object({
  serverName: z.string(),
  resourceOrigin: z.string(),
  issuerHost: z.string(),
  warning: z.string().optional(),
  action: z.enum(["connect", "confirm"]),
  confirm: z
    .object({
      root: z.string(),
      resource: z.string(),
      issuer: z.string(),
      digest: z.string(),
      digestKeyId: z.string(),
    })
    .optional(),
});

/** The card of an owner-declared server: its name only, linked to Settings. */
const declaredCardSchema = z.object({
  serverName: z.string(),
  action: z.literal("settings"),
});

const cardSchema = z.union([workspaceCardSchema, declaredCardSchema]);

/** The login card of an MCP server that needs the owner (`data-mcp-login-card`). */
export type McpLoginCard = z.infer<typeof cardSchema>;

/** The card of a Workspace entry, which offers Connect or Confirm in the Chat. */
type WorkspaceLoginCard = z.infer<typeof workspaceCardSchema>;

/** The card a `data-mcp-login-card` part holds, or `null` for any other shape. */
export function parseMcpLoginCardPart(part: unknown): McpLoginCard | null {
  const parsed = z.object({ data: cardSchema }).safeParse(part);

  return parsed.success ? parsed.data.data : null;
}

/**
 * A reply shows one card for each server: the last one, so a card added
 * again replaces a kept card with a stale action (add-owner-mcp-oauth M1).
 */
export function withoutReplacedLoginCards<Part>(
  parts: ReadonlyArray<Part>,
): Array<Part> {
  const servers = parts.map((part) => parseMcpLoginCardPart(part)?.serverName);

  return parts.filter((_, index) => {
    const server = servers[index];

    return server === undefined || servers.lastIndexOf(server) === index;
  });
}

/** Whether a Connect offer discloses what the card showed: the token origin, the login host, and the warning. */
function sameDisclosure(
  card: WorkspaceLoginCard,
  offer: OwnerMcpConnectResponse,
) {
  return (
    offer.resourceOrigin === card.resourceOrigin &&
    offer.issuerHost === card.issuerHost &&
    (offer.warning ?? undefined) === card.warning
  );
}

function ConfirmButton({
  chatId,
  card,
}: {
  chatId: string;
  card: WorkspaceLoginCard & {
    confirm: NonNullable<WorkspaceLoginCard["confirm"]>;
  };
}) {
  const confirm = useConfirmMcpBinding();

  return (
    <Button
      size="sm"
      disabled={confirm.isPending || confirm.isSuccess}
      onClick={() =>
        confirm.mutate({ chatId, server: card.serverName, ...card.confirm })
      }
    >
      {confirm.isSuccess ? "Confirmed" : "Confirm"}
    </Button>
  );
}

function ConnectButton({
  chatId,
  card,
  onChanged,
}: {
  chatId: string;
  card: WorkspaceLoginCard;
  onChanged: (offer: OwnerMcpConnectResponse) => void;
}) {
  const connect = useConnectMcpServer();

  return (
    <Button
      size="sm"
      disabled={connect.isPending}
      onClick={() =>
        connect.mutate(
          { chatId, server: card.serverName },
          {
            // A changed entry or login host is shown again before the login opens.
            onSuccess: (offer) =>
              sameDisclosure(card, offer)
                ? openLogin(offer.authorizationUrl)
                : onChanged(offer),
          },
        )
      }
    >
      Connect
    </Button>
  );
}

/** A Connect offer that differs from the card: the owner sees it before the login opens. */
function ChangedOffer({ offer }: { offer: OwnerMcpConnectResponse }) {
  return (
    <div role="alert">
      <p>
        The login changed. Tokens go to {offer.resourceOrigin}. Login is handled
        by {offer.issuerHost}.
      </p>
      {offer.warning != null && <p role="note">{offer.warning}</p>}
      <Button size="sm" onClick={() => openLogin(offer.authorizationUrl)}>
        Continue to login
      </Button>
    </div>
  );
}

/**
 * The notice of an owner-declared server that needs a login (L4): its name
 * and Connect in Settings. The card holds no URL; the link is built here.
 */
function DeclaredLoginCard({ serverName }: { serverName: string }) {
  return (
    <Alert className="my-2">
      <KeyRoundIcon />
      <AlertTitle>{`${serverName} needs a login`}</AlertTitle>
      <AlertDescription>
        <p>Connect it in Settings to use its tools in your Chats.</p>
      </AlertDescription>
      <AlertAction>
        <Link
          href="/settings/mcp-servers"
          className={buttonVariants({ size: "sm" })}
        >
          Connect in Settings
        </Link>
      </AlertAction>
    </Alert>
  );
}

/**
 * The login card of an MCP server that needs the owner (add-owner-mcp-oauth
 * D11): for a Workspace entry, the server, the origin that receives the
 * token, and the host that handles the login, with Connect when no grant
 * exists or Confirm when the owner's grant only needs approval for this
 * Workspace; for a declared server, a link to Settings. The model never sees it.
 */
export function McpLoginCardPart({
  chatId,
  card,
}: {
  chatId: string;
  card: McpLoginCard;
}) {
  if (card.action === "settings") {
    return <DeclaredLoginCard serverName={card.serverName} />;
  }

  return <WorkspaceLoginCardPart chatId={chatId} card={card} />;
}

function WorkspaceLoginCardPart({
  chatId,
  card,
}: {
  chatId: string;
  card: WorkspaceLoginCard;
}) {
  const [changed, setChanged] = useState<OwnerMcpConnectResponse | null>(null);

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
        {changed !== null && <ChangedOffer offer={changed} />}
      </AlertDescription>
      <AlertAction>
        {card.action === "confirm" && card.confirm !== undefined ? (
          <ConfirmButton
            chatId={chatId}
            card={{ ...card, confirm: card.confirm }}
          />
        ) : (
          <ConnectButton chatId={chatId} card={card} onChanged={setChanged} />
        )}
      </AlertAction>
    </Alert>
  );
}
