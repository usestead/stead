"use client";

import { type ComponentProps, useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import { FieldError } from "@workspace/ui/components/field";
import { Input } from "@workspace/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select";

import { DialogSubmitFooter } from "@/components/dialog-submit-footer";
import { submitOnEnter } from "@/components/mod-enter-submit";
import { SettingField } from "@/components/setting-field";
import {
  saveProblem,
  useSaveOwnerMcpServer,
  type OwnerMcpServerResponse,
  type SaveOwnerMcpServerRequest,
} from "@/lib/services/mcp-oauth/owner-settings";

type Mode = OwnerMcpServerResponse["mode"];

const MODES: Array<{ value: Mode; label: string }> = [
  { value: "oauth", label: "Login (OAuth)" },
  { value: "header", label: "Header value" },
  { value: "none", label: "None" },
];

type Draft = {
  name: string;
  url: string;
  mode: Mode;
  headerName: string;
  headerValue: string;
};

function draftOf(server: OwnerMcpServerResponse | undefined): Draft {
  return {
    name: server?.name ?? "",
    url: server?.url ?? "",
    mode: server?.mode ?? "oauth",
    headerName: server?.header?.name ?? "Authorization",
    headerValue: "",
  };
}

/** The request of a draft. An empty header value is left out, so an edit keeps the stored one. */
function requestOf(draft: Draft): SaveOwnerMcpServerRequest {
  return {
    name: draft.name.trim(),
    url: draft.url.trim(),
    mode: draft.mode,
    ...(draft.mode === "header" && {
      header: {
        name: draft.headerName.trim(),
        ...(draft.headerValue !== "" && { value: draft.headerValue }),
      },
    }),
  };
}

function isComplete(draft: Draft, valueSet: boolean): boolean {
  if (draft.name.trim() === "" || draft.url.trim() === "") return false;

  return (
    draft.mode !== "header" ||
    (draft.headerName.trim() !== "" && (valueSet || draft.headerValue !== ""))
  );
}

function valueHint(server: OwnerMcpServerResponse | undefined): string {
  if (server?.header == null) {
    return "Stead stores it encrypted and never shows it again.";
  }

  return server.header.valueSet
    ? "A value is set. Leave this empty to keep it. A new address or header name needs a new value."
    : "The stored value is gone. Enter it again.";
}

type FieldsProps = {
  draft: Draft;
  change: (next: Partial<Draft>) => void;
  onSubmit: () => void;
};

/** One single-line field of the form; Enter saves. */
function TextField({
  id,
  label,
  description,
  onSubmit,
  ...input
}: {
  id: string;
  label: string;
  description?: string;
  onSubmit: () => void;
} & ComponentProps<typeof Input>) {
  return (
    <SettingField id={id} label={label} description={description}>
      <Input
        id={id}
        autoComplete="off"
        onKeyDown={submitOnEnter(onSubmit)}
        {...input}
      />
    </SettingField>
  );
}

function HeaderFields({
  draft,
  change,
  onSubmit,
  hint,
}: FieldsProps & { hint: string }) {
  return (
    <>
      <TextField
        id="mcp-server-header-name"
        label="Header name"
        description="Authorization, or a name that starts with X-."
        value={draft.headerName}
        maxLength={256}
        onChange={(event) => change({ headerName: event.target.value })}
        onSubmit={onSubmit}
      />
      <TextField
        id="mcp-server-header-value"
        label="Header value"
        description={hint}
        type="password"
        // A browser ignores "off" on a password field and offers the account's.
        autoComplete="new-password"
        value={draft.headerValue}
        maxLength={8192}
        onChange={(event) => change({ headerValue: event.target.value })}
        onSubmit={onSubmit}
      />
    </>
  );
}

function ModeSelect({
  mode,
  onChange,
}: {
  mode: Mode;
  onChange: (mode: Mode) => void;
}) {
  return (
    <Select
      items={MODES}
      value={mode}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger id="mcp-server-mode">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {MODES.map(({ value, label }) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ServerFields({ draft, change, onSubmit }: FieldsProps) {
  return (
    <>
      <TextField
        id="mcp-server-name"
        label="Name"
        description="Letters, digits, _ and -. It starts the name of each tool."
        value={draft.name}
        maxLength={56}
        onChange={(event) => change({ name: event.target.value })}
        onSubmit={onSubmit}
      />
      <TextField
        id="mcp-server-url"
        label="Address"
        description="The https URL of the server."
        type="url"
        value={draft.url}
        maxLength={2048}
        onChange={(event) => change({ url: event.target.value })}
        onSubmit={onSubmit}
      />
      <SettingField
        id="mcp-server-mode"
        label="Authentication"
        action={
          <ModeSelect mode={draft.mode} onChange={(mode) => change({ mode })} />
        }
      />
    </>
  );
}

type FormProps = {
  server: OwnerMcpServerResponse | undefined;
  onClose: () => void;
};

function useServerForm({ server, onClose }: FormProps) {
  const [draft, setDraft] = useState(() => draftOf(server));
  const save = useSaveOwnerMcpServer();
  const complete = isComplete(draft, server?.header?.valueSet === true);
  const blocked = !complete || save.isPending;

  const change = (next: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...next }));

  const submit = () => {
    if (blocked) return;

    save.mutate(
      { id: server?.id, body: requestOf(draft) },
      { onSuccess: onClose },
    );
  };

  return { draft, change, submit, blocked, error: save.error };
}

/** Mounted while the dialog is open, so each opening starts from the stored row. */
function ServerForm({ server, onClose }: FormProps) {
  const { draft, change, submit, blocked, error } = useServerForm({
    server,
    onClose,
  });

  const fields = { draft, change, onSubmit: submit };

  return (
    <>
      <ServerFields {...fields} />
      {draft.mode === "header" && (
        <HeaderFields {...fields} hint={valueHint(server)} />
      )}
      {error !== null && <FieldError>{saveProblem(error)}</FieldError>}
      <DialogSubmitFooter
        onCancel={onClose}
        onSubmit={submit}
        submitLabel={server === undefined ? "Add" : "Save"}
        submitDisabled={blocked}
      />
    </>
  );
}

/**
 * Adds a declared MCP server, or edits `server`. The header value is
 * write-only: an edit shows that a value is set and never the value.
 *
 * @summary add or edit an MCP server of the owner
 */
export function McpServerDialog({
  open,
  server,
  onClose,
}: {
  open: boolean;
  server?: OwnerMcpServerResponse;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {server === undefined ? "Add a server" : `Edit ${server.name}`}
          </DialogTitle>
          <DialogDescription>
            Only your Chats use it. It connects when you send your next message.
          </DialogDescription>
        </DialogHeader>
        <ServerForm server={server} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
