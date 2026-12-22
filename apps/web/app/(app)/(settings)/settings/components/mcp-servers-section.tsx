"use client";

import { PlusIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { Alert, AlertAction, AlertTitle } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { toast } from "@workspace/ui/components/sonner";

import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import {
  useConnectOwnerMcpRow,
  useOwnerMcpSettings,
  useRemoveOwnerMcpRow,
  type OwnerMcpBindingResponse,
  type OwnerMcpConnectResponse,
  type OwnerMcpGrantResponse,
  type OwnerMcpRemoval,
  type OwnerMcpServerResponse,
  type OwnerMcpSettings,
} from "@/lib/services/mcp-oauth/owner-settings";

import { McpConnectDialog } from "./mcp-connect-dialog";
import { McpServerDialog } from "./mcp-server-dialog";

/** The states as `credential:status` names them. */
const STATE_LABELS = {
  active: "Active",
  "needs login": "Needs login",
  "not stored": "Not stored",
  "key missing": "Key missing",
};

function StateBadge({ state }: { state: keyof typeof STATE_LABELS }) {
  return (
    <Badge variant={state === "active" ? "secondary" : "outline"}>
      {STATE_LABELS[state]}
    </Badge>
  );
}

/** What the page has open: a form, a login offer, or a question. */
type Open =
  | { kind: "add" }
  | { kind: "edit"; server: OwnerMcpServerResponse }
  | { kind: "connect"; offer: OwnerMcpConnectResponse }
  | { kind: "remove"; row: OwnerMcpRemoval; name: string };

type RowActions = {
  connect: (row: { kind: "server" | "binding"; id: string }) => void;
  connecting: boolean;
  edit: (server: OwnerMcpServerResponse) => void;
  /** Asks first; `name` is what the question names. */
  remove: (row: OwnerMcpRemoval, name: string) => void;
};

/** One row: its name and state with the actions, then where it points. */
function Row({
  name,
  badge,
  details,
  children,
}: {
  name: string;
  badge?: ReactNode;
  details: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();

  return (
    <li aria-labelledby={titleId} className="space-y-1 px-4 py-3">
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 id={titleId} className="text-sm font-medium wrap-anywhere">
            {name}
          </h3>
          {badge}
        </div>
        <div className="flex gap-2">{children}</div>
      </div>
      <div className="text-xs wrap-anywhere text-muted-foreground">
        {details}
      </div>
    </li>
  );
}

function RowButton({
  label,
  name,
  onClick,
  disabled,
}: {
  label: string;
  name: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={`${label} ${name}`}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </Button>
  );
}

/** Where a declaration points, and the header it sends, never the value. */
function ServerDetails({ server }: { server: OwnerMcpServerResponse }) {
  return (
    <>
      <p>{server.url}</p>
      {server.header !== null && <p>{headerNote(server.header)}</p>}
    </>
  );
}

function headerNote(
  header: NonNullable<OwnerMcpServerResponse["header"]>,
): string {
  return header.valueSet
    ? `Sends ${header.name}. A value is set.`
    : `The value of ${header.name} is gone. Edit the server to enter it again.`;
}

function ServerRow({
  server,
  actions,
}: {
  server: OwnerMcpServerResponse;
  actions: RowActions;
}) {
  return (
    <Row
      name={server.name}
      badge={server.state !== null && <StateBadge state={server.state} />}
      details={<ServerDetails server={server} />}
    >
      {server.mode === "oauth" && (
        <RowButton
          label="Connect"
          name={server.name}
          disabled={actions.connecting}
          onClick={() => actions.connect({ kind: "server", id: server.id })}
        />
      )}
      <RowButton
        label="Edit"
        name={server.name}
        onClick={() => actions.edit(server)}
      />
      <RowButton
        label="Delete"
        name={server.name}
        onClick={() =>
          actions.remove({ kind: "server", id: server.id }, server.name)
        }
      />
    </Row>
  );
}

function GrantRow({
  grant,
  actions,
}: {
  grant: OwnerMcpGrantResponse;
  actions: RowActions;
}) {
  return (
    <Row
      name={grant.resource}
      badge={<StateBadge state={grant.state} />}
      details={<p>Login at {grant.issuer}</p>}
    >
      <RowButton
        label="Disconnect"
        name={grant.resource}
        onClick={() =>
          actions.remove({ kind: "grant", id: grant.id }, grant.resource)
        }
      />
    </Row>
  );
}

/** The Workspace root that may use the login, and that login. */
function BindingDetails({ binding }: { binding: OwnerMcpBindingResponse }) {
  return (
    <>
      <p>
        {binding.rootPath} on {binding.machine}
      </p>
      <p>
        Uses the login for {binding.resource} at {binding.issuer}
      </p>
    </>
  );
}

function BindingRow({
  binding,
  actions,
}: {
  binding: OwnerMcpBindingResponse;
  actions: RowActions;
}) {
  return (
    <Row
      name={binding.serverName}
      badge={<StateBadge state={binding.state} />}
      details={<BindingDetails binding={binding} />}
    >
      <RowButton
        label="Connect"
        name={binding.serverName}
        disabled={actions.connecting}
        onClick={() => actions.connect({ kind: "binding", id: binding.id })}
      />
      <RowButton
        label="Disconnect"
        name={binding.serverName}
        onClick={() =>
          actions.remove(
            { kind: "binding", id: binding.id },
            binding.serverName,
          )
        }
      />
    </Row>
  );
}

function Group({
  title,
  description,
  empty,
  action,
  children,
}: {
  title: string;
  description: string;
  empty: string;
  action?: ReactNode;
  children: Array<ReactNode>;
}) {
  const titleId = useId();

  return (
    <section className="space-y-3" aria-labelledby={titleId}>
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {action}
      </div>
      {children.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="overflow-hidden rounded-lg border">
          <ul className="divide-y" aria-labelledby={titleId}>
            {children}
          </ul>
        </div>
      )}
    </section>
  );
}

/** What each removal asks, and what it changes elsewhere. */
const REMOVALS: Record<
  OwnerMcpRemoval["kind"],
  { verb: string; consequence: string }
> = {
  server: {
    verb: "Delete",
    consequence:
      "Your Chats lose its tools, and its header value is deleted. A login stays, because another server can use it.",
  },
  grant: {
    verb: "Disconnect",
    consequence:
      "Every server and Workspace that uses this login needs a new one, and you confirm each Workspace again.",
  },
  binding: {
    verb: "Disconnect",
    consequence:
      "This server stops using your login in this Workspace. The login itself stays, and other servers can use it.",
  },
};

function RemoveDialog({
  target,
  onClose,
}: {
  target: Extract<Open, { kind: "remove" }>;
  onClose: () => void;
}) {
  const remove = useRemoveOwnerMcpRow();
  const { verb, consequence } = REMOVALS[target.row.kind];

  return (
    <ConfirmDeleteDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${verb} ${target.name}?`}
      description={consequence}
      confirmLabel={verb}
      isPending={remove.isPending}
      onConfirm={() =>
        remove.mutate(target.row, {
          onSuccess: ({ revocationUnconfirmed }) => {
            onClose();

            if (revocationUnconfirmed) {
              toast.warning(
                "Stead deleted the login. The authorization server did not confirm that it revoked the token.",
              );
            }
          },
          onError: () =>
            toast.error(`Couldn't ${verb.toLowerCase()}. Try again.`),
        })
      }
    />
  );
}

/** The one dialog the page has open. */
function OpenDialog({
  open,
  onClose,
}: {
  open: Open | null;
  onClose: () => void;
}) {
  switch (open?.kind) {
    case "add":
      return <McpServerDialog onClose={onClose} />;
    case "edit":
      return <McpServerDialog server={open.server} onClose={onClose} />;
    case "connect":
      return <McpConnectDialog offer={open.offer} onClose={onClose} />;
    case "remove":
      return <RemoveDialog target={open} onClose={onClose} />;
    case undefined:
      return null;
  }
}

type GroupProps<Row> = { rows: Array<Row>; actions: RowActions };

function ServersGroup({
  rows,
  actions,
  onAdd,
}: GroupProps<OwnerMcpServerResponse> & { onAdd: () => void }) {
  return (
    <Group
      title="Your servers"
      description="Only you can use these. Each one connects when you send a message."
      empty="You have added no servers."
      action={
        <Button variant="outline" size="sm" onClick={onAdd}>
          <PlusIcon aria-hidden />
          Add a server
        </Button>
      }
    >
      {rows.map((server) => (
        <ServerRow key={server.id} server={server} actions={actions} />
      ))}
    </Group>
  );
}

function GrantsGroup({ rows, actions }: GroupProps<OwnerMcpGrantResponse>) {
  return (
    <Group
      title="Logins"
      description="The logins Stead holds for you. Servers with the same address share one."
      empty="Stead holds no logins for you."
    >
      {rows.map((grant) => (
        <GrantRow key={grant.id} grant={grant} actions={actions} />
      ))}
    </Group>
  );
}

function BindingsGroup({ rows, actions }: GroupProps<OwnerMcpBindingResponse>) {
  return (
    <Group
      title="Workspace access"
      description="The Workspaces whose own servers can use one of your logins. You confirm one from its card in a Chat."
      empty="No Workspace uses your logins."
    >
      {rows.map((binding) => (
        <BindingRow key={binding.id} binding={binding} actions={actions} />
      ))}
    </Group>
  );
}

function Groups({ data }: { data: OwnerMcpSettings }) {
  const [open, setOpen] = useState<Open | null>(null);
  const connect = useConnectOwnerMcpRow();

  const actions: RowActions = {
    edit: (server) => setOpen({ kind: "edit", server }),
    remove: (row, name) => setOpen({ kind: "remove", row, name }),
    connecting: connect.isPending,
    connect: (row) =>
      connect.mutate(row, {
        // A form the owner opened while the login started keeps its place.
        onSuccess: (offer) =>
          setOpen((current) => current ?? { kind: "connect", offer }),
        onError: () => toast.error("Couldn't start the login. Try again."),
      }),
  };

  return (
    <>
      <ServersGroup
        rows={data.servers}
        actions={actions}
        onAdd={() => setOpen({ kind: "add" })}
      />
      <GrantsGroup rows={data.grants} actions={actions} />
      <BindingsGroup rows={data.bindings} actions={actions} />
      <OpenDialog open={open} onClose={() => setOpen(null)} />
    </>
  );
}

/**
 * The owner's MCP servers: the servers they declared, the logins Stead holds,
 * and the Workspaces that may use one. Reading it connects to no server.
 *
 * @summary the owner's MCP servers, logins, and Workspace access
 */
export function McpServersSection() {
  const { data, isError, refetch } = useOwnerMcpSettings();

  // A failed refetch keeps the lists on screen; only a first load can fail here.
  if (data !== undefined) return <Groups data={data} />;

  if (isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Could not load your MCP servers.</AlertTitle>
        <AlertAction>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            Try again
          </Button>
        </AlertAction>
      </Alert>
    );
  }

  return <McpServersSectionLoading />;
}

/** The section's placeholder while its data loads, on the server or here. */
export function McpServersSectionLoading() {
  return <Skeleton className="h-44" />;
}
