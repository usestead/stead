"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

import { isInsideQuietHours } from "@/lib/quiet-hours";
import { useQuietHoursQuery } from "@/lib/services/quiet-hours/queries";

import { QuietHoursNotice, WELLBEING_PATH } from "./quiet-hours-notice";

/**
 * Shows the quiet-hours notice over the signed-in app while the device clock
 * is inside the owner's window. It is friction, not a lock: nothing is
 * disabled and no Run stops.
 *
 * The clock is read on mount and on every return to a visible page, and a
 * window that resolves or changes is tested against it. It sets no timer, so a window that begins while the page
 * stays visible waits for the next return. "Open anyway" is state of this
 * page view only: hiding the page clears it, and nothing is stored. A pending
 * or failed read shows no notice, so a failed read cannot lock the owner out.
 * The Wellbeing page is exempt, so the owner can always adjust.
 */
export function QuietHoursGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { data } = useQuietHoursQuery();
  const [now, setNow] = useState(() => new Date());
  const [openedAnyway, setOpenedAnyway] = useState(false);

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
  }, []);

  const startMinute = data?.window?.startMinute;
  const endMinute = data?.window?.endMinute;

  const inside =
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
