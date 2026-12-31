"use client";

import { memo, useEffect, useState } from "react";

import { Button } from "@workspace/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";

import { useChatContext } from "@/contexts/chat-context";
import {
  isPermissionMode,
  type PermissionMode,
} from "@/lib/services/permission-modes/mode";
import {
  usePermissionModesQuery,
  type PermissionModesResponse,
} from "@/lib/services/permission-modes/queries";

import { useComposerControlSize } from "./composer-control-size";
import { ComposerTooltip } from "./composer-tooltip";

type PermissionModeDetails = {
  title: string;
  description: string;
};

const PERMISSION_MODE_DETAILS: Record<PermissionMode, PermissionModeDetails> = {
  default: {
    title: "Default",
    description: "Applies the operator tool policy.",
  },
  bypass: {
    title: "Bypass",
    description: "Skips the operator's tool policy.",
  },
  "read-only": {
    title: "Read-only",
    description: "Reads only. Edits, commands, and MCP tools are refused.",
  },
};

function PermissionModeItem({ mode }: { mode: PermissionMode }) {
  const details = PERMISSION_MODE_DETAILS[mode];

  return (
    <DropdownMenuRadioItem value={mode} className="items-start">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium">{details.title}</span>
        <span className="text-muted-foreground text-xs whitespace-nowrap">
          {details.description}
        </span>
      </span>
    </DropdownMenuRadioItem>
  );
}

export type PermissionModeSelectorProps = {
  /** The Chat whose next Run will request the selected mode. */
  chatId: string;
  /** Show which delivery choices use the selection in a live composer. */
  runActive?: boolean;
};

function PermissionModeTrigger({
  open,
  selectedMode,
  title,
}: {
  open: boolean;
  selectedMode: PermissionMode;
  title: string;
}) {
  return (
    <ComposerTooltip
      label="Permissions"
      render={
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              // Bypass keeps the destructive tint: it is the one mode that
              // skips tool-permission checks, so it must not read as a quiet
              // label.
              variant={selectedMode === "bypass" ? "destructive" : "ghost"}
              size={useComposerControlSize()}
              aria-label={`Permission mode, ${title}`}
              aria-expanded={open}
            />
          }
        />
      }
    >
      {/* Regular weight: a quiet setting under the input, not an action. */}
      <span className="font-normal text-trim-cap">{title}</span>
    </ComposerTooltip>
  );
}

/**
 * Resets a chat's stored selection to `default` when the operator withdraws
 * the selected mode from the listing, so the transport stops sending a mode
 * the composer can no longer show.
 */
function useReconcileWithdrawnMode(
  chatId: string,
  modes: PermissionModesResponse["modes"] | undefined,
) {
  const { getPermissionMode, setPermissionMode } = useChatContext();
  const selectedMode = getPermissionMode(chatId);
  useEffect(() => {
    if (modes === undefined || selectedMode === "default") return;

    if (!modes.some(({ value }) => value === selectedMode)) {
      setPermissionMode(chatId, "default");
    }
  }, [chatId, modes, selectedMode, setPermissionMode]);
}

function PermissionModeMenu({
  runActive,
  children,
}: {
  runActive: boolean;
  children: React.ReactNode;
}) {
  const guidanceId = React.useId();

  return (
    <DropdownMenuContent
      side="top"
      align="start"
      // Size to the one-line mode descriptions. Only the guidance wraps.
      className="w-auto min-w-72"
      aria-label="Permission mode"
      aria-describedby={runActive ? guidanceId : undefined}
    >
      {runActive && (
        <DropdownMenuLabel id={guidanceId} className="max-w-72">
          Steer and Interrupt keep the current Run's permissions. Choose Queue
          to request this mode for a new Run.
        </DropdownMenuLabel>
      )}
      {children}
    </DropdownMenuContent>
  );
}

/**
 * Selects the mode to request for a new Run. The operator controls which
 * modes appear. With only the default enabled, there is no choice to show.
 */
export const PermissionModeSelector = memo(function PermissionModeSelector({
  chatId,
  runActive = false,
}: PermissionModeSelectorProps) {
  const [open, setOpen] = useState(false);
  const { getPermissionMode, setPermissionMode } = useChatContext();
  const modes = usePermissionModesQuery().data?.modes;
  const selectedMode = getPermissionMode(chatId);

  useReconcileWithdrawnMode(chatId, modes);

  if (modes === undefined || modes.length < 2) return null;

  const { title } = PERMISSION_MODE_DETAILS[selectedMode];

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <PermissionModeTrigger
        open={open}
        selectedMode={selectedMode}
        title={runActive ? `New Run: ${title}` : title}
      />
      <PermissionModeMenu runActive={runActive}>
        <DropdownMenuRadioGroup
          value={selectedMode}
          onValueChange={(value) => {
            if (isPermissionMode(value)) setPermissionMode(chatId, value);
          }}
        >
          {modes.map(({ value }) => {
            if (!isPermissionMode(value)) return null;

            return <PermissionModeItem key={value} mode={value} />;
          })}
        </DropdownMenuRadioGroup>
      </PermissionModeMenu>
    </DropdownMenu>
  );
});
