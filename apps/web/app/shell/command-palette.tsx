"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";

import dynamic from "next/dynamic";

import { useShortcut } from "@/lib/shortcuts/shortcuts-context";

const loadDialog = () => import("./command-palette-dialog");

// The dialog (cmdk, chat search, its queries) is fetched apart from the
// shell: no page needs it to paint.
const CommandPaletteDialog = dynamic(
  () => loadDialog().then((module) => module.CommandPaletteDialog),
  { ssr: false },
);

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

/**
 * Owns whether the palette is open and its ⌘K chord. The dialog mounts on the
 * first open and stays mounted, so its query survives a close. Its chunk is
 * fetched shortly after the shell mounts, so that first open does not wait
 * on the network.
 */
export function CommandPaletteProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);

  if (open && !opened) setOpened(true);

  useShortcut("palette.toggle", () => setOpen((current) => !current));

  useEffect(() => {
    const handle = setTimeout(() => void loadDialog(), 2000);

    return () => clearTimeout(handle);
  }, []);

  const context = useMemo(() => ({ open: () => setOpen(true) }), []);

  return (
    <CommandPaletteContext.Provider value={context}>
      {children}
      {opened ? <CommandPaletteDialog open={open} setOpen={setOpen} /> : null}
    </CommandPaletteContext.Provider>
  );
}
