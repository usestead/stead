import { useMutation } from "@tanstack/react-query";

import { createAuthenticatedBrowserFetch } from "@/lib/api/fetch";
import {
  confirmOwnerMcpBinding,
  connectOwnerMcpServer,
} from "@/lib/api/generated/mcp-oauth/mcp-oauth";
import type { ConfirmOwnerMcpBindingRequest } from "@/lib/api/generated/models/confirmOwnerMcpBindingRequest";
import { toast } from "@workspace/ui/components/sonner";

/**
 * Connect from a login card: the API starts an owner login for the Workspace
 * entry of the Chat and answers its authorization URL, which the browser then
 * opens. The callback page links back to the Chat.
 */
export function useConnectMcpServer(
  navigate: (url: string) => void = (url) => window.location.assign(url),
) {
  return useMutation({
    mutationFn: (input: { chatId: string; server: string }) =>
      connectOwnerMcpServer(
        input,
        { cache: "no-store" },
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    onSuccess: (offer) => navigate(offer.authorizationUrl),
    onError: () => toast.error("Couldn't start the login. Try again."),
  });
}

/**
 * Confirm from a login card: the API reads the entry again and binds the
 * standing grant to it when the digest still names it. The next Run attempt
 * connects the server.
 */
export function useConfirmMcpBinding() {
  return useMutation({
    mutationFn: (input: ConfirmOwnerMcpBindingRequest) =>
      confirmOwnerMcpBinding(
        input,
        undefined,
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    onSuccess: (_result, input) =>
      toast.success(`${input.server} connects at your next message.`),
    onError: () =>
      toast.error(
        "Couldn't confirm. The server entry may have changed; enter the Workspace again.",
      ),
  });
}
