"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

import { useHydrated } from "@/lib/hooks/use-hydrated";
import { isInsideQuietHours } from "@/lib/quiet-hours";
import { useQuietHoursQuery } from "@/lib/services/quiet-hours/queries";

import { QuietHoursNotice, WELLBEING_PATH } from "./quiet-hours-notice";

/** Re-reads the clock on every return to a visible page; hiding the page
 *  clears "Open anyway". */
function useVisibilityChange(
  setNow: (now: Date) => void,
  setOpenedAnyway: (opened: boolean) => void,
) {
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        setNow(new Date());
      } else {
        setOpenedAnyway(false);
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);

    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [setNow, setOpenedAnyway]);
}

/**
 * Shows the quiet-hours notice over the signed-in app while the device clock
 * is inside the owner's window. It is friction, not a lock: nothing is
 * disabled and no Run stops.
 *
 * The clock is read on mount, on every return to a visible page, and
 * whenever the path or the window changes, so a window saved on the Wellbeing
 * page applies on the next page. It sets no timer, so a window that begins
 * while the owner stays on one visible page waits for the next return. "Open anyway" is state of this
 * page view only: hiding the page clears it, and nothing is stored. A pending
 * or failed read, including a failed refetch, shows no notice, so a failed read cannot lock the owner out.
 * The Wellbeing page is exempt, so the owner can always adjust.
 *
 * The window arrives in the server HTML, but the clock that decides is the
 * device's, so the notice is evaluated only once the page has hydrated.
 */
export function QuietHoursGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { data, isError } = useQuietHoursQuery();
  const [now, setNow] = useState(() => new Date());
  const [openedAnyway, setOpenedAnyway] = useState(false);

  useVisibilityChange(setNow, setOpenedAnyway);

  const startMinute = data?.window?.startMinute;
  const endMinute = data?.window?.endMinute;

  // Re-read the clock when the path or the window changes: the gate stays
  // mounted across in-app navigation, so the mount-time clock goes stale.
  const clockKey = `${pathname} ${startMinute} ${endMinute}`;
  const [readAt, setReadAt] = useState(clockKey);

  if (readAt !== clockKey) {
    setReadAt(clockKey);
    setNow(new Date());
  }

  const hydrated = useHydrated();

  // A failed refetch keeps the last data; fail open on it like a first read.
  const inside =
    hydrated &&
    !isError &&
    startMinute !== undefined &&
    endMinute !== undefined &&
    isInsideQuietHours({ startMinute, endMinute }, now);

  const showNotice = inside && !openedAnyway && pathname !== WELLBEING_PATH;

  return (
    <>
      {children}
      {showNotice ? (
        <QuietHoursNotice onOpenAnyway={() => setOpenedAnyway(true)} />
      ) : null}
    </>
  );
}
