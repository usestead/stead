import { useSyncExternalStore } from "react";

const subscribeNever = () => () => {};

/**
 * False in the server HTML and while React hydrates it, true from then on
 * (and at once on a client navigation). A control that would lose input
 * typed before hydration stays disabled until this is true.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
}
