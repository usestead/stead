"use client";

import {
  type ComponentType,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import { toast } from "@workspace/ui/components/sonner";

import { useShortcut } from "@/lib/shortcuts/shortcuts-context";

type DialogProps = { open: boolean; setOpen: (open: boolean) => void };

let dialogModule: Promise<ComponentType<DialogProps>> | null = null;

/**
 * The dialog (cmdk, chat search, its queries) is fetched apart from the
 * shell: no page needs it to paint. A failed fetch is forgotten, so the next
 * open fetches again.
 */
function loadDialog(): Promise<ComponentType<DialogProps>> {
  dialogModule ??= import("./command-palette-dialog").then(
    (module) => module.CommandPaletteDialog,
    (error: unknown) => {
      dialogModule = null;
      throw error;
    },
  );

  return dialogModule;
}

const CommandPaletteContext = createContext<{ open: () => void } | null>(null);

/** Opens the command palette (for a trigger button anywhere in the chat app). */
export function useCommandPalette() {
  const ctx = useContext(CommandPaletteContext);

  if (!ctx) {
    throw new Error(
      "useCommandPalette must be used within CommandPaletteProvider",
    );
  }

  return ctx;
}

/** The dialog component once its chunk has loaded, and a way to ask for it.
 *  The chunk is fetched shortly after the shell mounts, so a first open does
 *  not wait on the network; a failed fetch shows a toast and is retried by
 *  the next open. */
function useDialogComponent() {
  const [Dialog, setDialog] = useState<ComponentType<DialogProps> | null>(null);

  const request = useCallback(
    (onFailure: () => void) =>
      void loadDialog().then(
        (component) => setDialog(() => component),
        onFailure,
      ),
    [],
  );

  useEffect(() => {
    const handle = setTimeout(() => request(() => {}), 2000);

    return () => clearTimeout(handle);
  }, [request]);

  return { Dialog, request };
}

/**
 * Owns whether the palette is open and its ⌘K chord. The dialog mounts on the
 * first open and stays mounted, so its query survives a close.
 */
export function CommandPaletteProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const { Dialog, request } = useDialogComponent();

  if (open && !opened) setOpened(true);

  const show = useCallback(() => {
    setOpen(true);
    request(() => {
      setOpen(false);
      toast.error("Search could not load. Try again.");
    });
  }, [request]);

  useShortcut("palette.toggle", () => (open ? setOpen(false) : show()));

  const context = useMemo(() => ({ open: show }), [show]);

  return (
    <CommandPaletteContext.Provider value={context}>
      {children}
      {opened && Dialog ? <Dialog open={open} setOpen={setOpen} /> : null}
    </CommandPaletteContext.Provider>
  );
}
