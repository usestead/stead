import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { getApiErrorInfo } from "../../api/errors";
import { createAuthenticatedBrowserFetch } from "../../api/fetch";
import {
  connectOwnerMcpBinding,
  connectOwnerMcpDeclaration,
  createOwnerMcpServer,
  deleteOwnerMcpServer,
  disconnectOwnerMcpBinding,
  disconnectOwnerMcpGrant,
  listOwnerMcpBindings,
  listOwnerMcpGrants,
  listOwnerMcpServers,
  updateOwnerMcpServer,
} from "../../api/generated/mcp-oauth/mcp-oauth";
import { OwnerMcpServerFailureReason } from "../../api/generated/models";
import type {
  OwnerMcpBindingResponse,
  OwnerMcpConnectResponse,
  OwnerMcpGrantResponse,
  OwnerMcpServerResponse,
  SaveOwnerMcpServerRequest,
} from "../../api/generated/models";

export type {
  OwnerMcpBindingResponse,
  OwnerMcpConnectResponse,
  OwnerMcpGrantResponse,
  OwnerMcpServerResponse,
  SaveOwnerMcpServerRequest,
};

export const ownerMcpQueryKeys = {
  all: ["owner-mcp"] as const,
  settings: () => [...ownerMcpQueryKeys.all, "settings"] as const,
};

function authenticatedFetch(): typeof fetch {
  return createAuthenticatedBrowserFetch(globalThis.fetch);
}

export type OwnerMcpSettings = {
  servers: Array<OwnerMcpServerResponse>;
  grants: Array<OwnerMcpGrantResponse>;
  bindings: Array<OwnerMcpBindingResponse>;
};

/**
 * The declarations, logins, and grant bindings of the owner. They are one
 * query, because a login or a disconnect changes the state of all three.
 */
export async function readOwnerMcpSettings(
  options: RequestInit | undefined,
  fetchImpl: typeof fetch,
): Promise<OwnerMcpSettings> {
  const [{ servers }, { grants }, { bindings }] = await Promise.all([
    listOwnerMcpServers(options, fetchImpl),
    listOwnerMcpGrants(options, fetchImpl),
    listOwnerMcpBindings(options, fetchImpl),
  ]);

  return { servers, grants, bindings };
}

export function fetchOwnerMcpSettings(): Promise<OwnerMcpSettings> {
  return readOwnerMcpSettings(undefined, authenticatedFetch());
}

export function useOwnerMcpSettings() {
  return useQuery({
    queryKey: ownerMcpQueryKeys.settings(),
    queryFn: fetchOwnerMcpSettings,
  });
}

function useInvalidateSettings() {
  const client = useQueryClient();

  return () =>
    client.invalidateQueries({ queryKey: ownerMcpQueryKeys.settings() });
}

/** Creates a declaration, or replaces the one with `id`. */
export function useSaveOwnerMcpServer() {
  const invalidate = useInvalidateSettings();

  return useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id?: string;
      body: SaveOwnerMcpServerRequest;
    }) =>
      id === undefined
        ? createOwnerMcpServer(body, undefined, authenticatedFetch())
        : updateOwnerMcpServer(id, body, undefined, authenticatedFetch()),
    onSuccess: invalidate,
  });
}

/** What a row of the page can remove: a declaration, a login, or a grant binding. */
export type OwnerMcpRemoval = {
  kind: "server" | "grant" | "binding";
  id: string;
};

/** Whether a login was removed and its issuer confirmed no revocation of the token. */
export type OwnerMcpRemoved = { revocationUnconfirmed: boolean };

export async function removeOwnerMcpRow({
  kind,
  id,
}: OwnerMcpRemoval): Promise<OwnerMcpRemoved> {
  if (kind === "grant") {
    const { revocation } = await disconnectOwnerMcpGrant(
      id,
      undefined,
      authenticatedFetch(),
    );

    return { revocationUnconfirmed: revocation !== "confirmed" };
  }

  await (kind === "server" ? deleteOwnerMcpServer : disconnectOwnerMcpBinding)(
    id,
    undefined,
    authenticatedFetch(),
  );

  return { revocationUnconfirmed: false };
}

export function useRemoveOwnerMcpRow() {
  const invalidate = useInvalidateSettings();

  return useMutation({
    mutationFn: removeOwnerMcpRow,
    // A row that another tab removed answers 404: the list is stale either way.
    onSettled: invalidate,
  });
}

/** Starts a login for a declaration or a grant binding, and answers what it discloses. */
export function useConnectOwnerMcpRow() {
  return useMutation({
    mutationFn: ({ kind, id }: { kind: "server" | "binding"; id: string }) =>
      (kind === "server" ? connectOwnerMcpDeclaration : connectOwnerMcpBinding)(
        id,
        { cache: "no-store" },
        authenticatedFetch(),
      ),
  });
}

const SAVE_PROBLEMS: Record<OwnerMcpServerFailureReason, string> = {
  invalid_url: "Enter an https URL without a user name or password.",
  invalid_header_name:
    "Use Authorization or a header name that starts with X-.",
  invalid_header_value:
    "The header value has a character a header cannot hold.",
  header_value_required: "Enter the header value.",
  name_collision: "The operator already uses this name. Choose another one.",
  name_taken: "You already have a server with this name.",
  key_missing:
    "This installation cannot store secrets. Ask the operator to configure a Credential key.",
};

const refusal = z.object({ reason: z.enum(OwnerMcpServerFailureReason) });

/** What the owner can do about a refused save. */
export function saveProblem(error: unknown): string {
  const refused = refusal.safeParse(getApiErrorInfo(error));

  return refused.success
    ? SAVE_PROBLEMS[refused.data.reason]
    : "Couldn't save the server. Check the fields and try again.";
}
