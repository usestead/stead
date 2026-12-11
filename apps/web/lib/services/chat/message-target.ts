import { useCallback, useState, useSyncExternalStore } from "react";

const MESSAGE_TARGET_HASH = /^#msg-([1-9]\d*)$/;

// An accepted target-window send (finished or interrupted) returned the view
// to latest while the address still names the message (see `resolveLatest`).
// It holds for that chat and that hash until the next hash navigation; the
// remounted live view then skips the last-turn restore (#1084): the composer
// already holds the selections that send used.
type LatestOverride = { chatId: string; hash: string };

export function parseMessageTargetHash(hash: string): number | null {
  const match = MESSAGE_TARGET_HASH.exec(hash);

  if (match === null) return null;

  const sequence = Number(match[1]);

  return Number.isSafeInteger(sequence) ? sequence : null;
}

/**
 * Hash fragments are browser-only navigation state, so the server renders
 * the latest view (`targetSeq: null`) and hydration starts from the same.
 * A page loaded on a `#msg-N` address switches to that message's window
 * right after hydration.
 */
export type MessageTargetControl = {
  targetSeq: number | null;
  // Whether the current resolution came from an accepted target send (see
  // LatestOverride) rather than a hash navigation.
  resolvedAfterSend: boolean;
  resolveLatest: () => void;
};

const readHash = () => window.location.hash;
const serverHash = () => "";

export function useMessageTarget(chatId: string): MessageTargetControl {
  const [override, setOverride] = useState<LatestOverride | null>(null);

  const subscribe = useCallback((notify: () => void) => {
    const onHashChange = () => {
      // A hash navigation is a new navigation, not another resolution.
      setOverride(null);
      notify();
    };

    window.addEventListener("hashchange", onHashChange);

    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const hash = useSyncExternalStore(subscribe, readHash, serverHash);

  const resolveLatest = useCallback(() => {
    setOverride({ chatId, hash: window.location.hash });
  }, [chatId]);

  const resolvedAfterSend =
    override !== null && override.chatId === chatId && override.hash === hash;

  return {
    resolveLatest,
    targetSeq: resolvedAfterSend ? null : parseMessageTargetHash(hash),
    resolvedAfterSend,
  };
}
