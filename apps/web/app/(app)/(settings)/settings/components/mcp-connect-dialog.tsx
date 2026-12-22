"use client";

import { Button } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";

import { openLogin } from "@/lib/services/mcp-oauth/owner-actions";
import type { OwnerMcpConnectResponse } from "@/lib/services/mcp-oauth/owner-settings";

function ScopeLines({ offer }: { offer: OwnerMcpConnectResponse }) {
  if (offer.scope === undefined) return null;

  return (
    <>
      <p className="wrap-anywhere">
        It asks for the scope <code>{offer.scope.requested}</code>.
      </p>
      {offer.scope.added === "" ? null : (
        <p className="wrap-anywhere">
          The server asked for <code>{offer.scope.added}</code> in addition.
        </p>
      )}
    </>
  );
}

/**
 * What a login discloses before the browser leaves Stead: the origin that
 * receives the tokens, the host that handles the login, the warning about
 * another domain, and the scope.
 *
 * @summary the disclosure before an MCP login opens
 */
export function McpConnectDialog({
  offer,
  onClose,
}: {
  offer: OwnerMcpConnectResponse | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={offer !== null} onOpenChange={(open) => !open && onClose()}>
      {offer !== null && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{`Log in to ${offer.serverName}`}</DialogTitle>
            <DialogDescription>
              Tokens go to {offer.resourceOrigin}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            <p className="wrap-anywhere">
              {offer.warning ?? `Login is handled by ${offer.issuerHost}.`}
            </p>
            <ScopeLines offer={offer} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => openLogin(offer.authorizationUrl)}>
              Continue to login
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
