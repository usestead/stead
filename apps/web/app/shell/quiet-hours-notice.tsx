"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { MoonIcon } from "lucide-react";

import { Button, buttonVariants } from "@workspace/ui/components/button";

import {
  drawQuietHours,
  greetingName,
  type QuietHoursLine,
} from "@/lib/greeting";
import { useMe } from "@/lib/services/auth/queries";
import { usePersonalizationQuery } from "@/lib/services/personalization/queries";

export const WELLBEING_PATH = "/settings/wellbeing";

/** The line for this showing, drawn once from the greeting engine for the
 *  name the new-chat greeting would use. It is null until the name loads,
 *  and the notice opens only then, so the heading never changes under the
 *  reader. */
function useQuietHoursLine() {
  const [roll] = useState(Math.random);
  const personalization = usePersonalizationQuery();
  const me = useMe();

  // Kept from the first draw: a later name read, such as a refetch over
  // cached data, does not change an open notice.
  const [line, setLine] = useState<QuietHoursLine | null>(null);

  if (line === null && !personalization.isPending && !me.isPending) {
    const drawn = drawQuietHours(
      greetingName(personalization.data?.preferredName, me.data?.name),
      roll,
    );

    setLine(drawn);

    return drawn;
  }

  return line;
}

/** The two actions: past the notice, or on to the Wellbeing settings. */
function NoticeActions({
  primary,
  onOpenAnyway,
}: {
  primary: React.Ref<HTMLButtonElement>;
  onOpenAnyway: () => void;
}) {
  return (
    <div className="flex w-full flex-col gap-2">
      <Button ref={primary} size="lg" className="w-full" onClick={onOpenAnyway}>
        Open Stead anyway
      </Button>
      <Link
        href={WELLBEING_PATH}
        className={buttonVariants({
          variant: "outline",
          size: "lg",
          className: "w-full",
        })}
      >
        Adjust quiet hours
      </Link>
    </div>
  );
}

/** The icon, heading and subline. On a phone this fills the space above the
 *  actions, which sit at the bottom within thumb reach; from `sm` up the
 *  whole notice is one centered group. */
function NoticeMessage({ line }: { line: QuietHoursLine | null }) {
  return (
    <div className="flex w-full max-w-sm flex-1 flex-col items-center justify-center gap-6 text-center sm:flex-none">
      <MoonIcon aria-hidden="true" className="size-10 text-muted-foreground" />
      <div className="flex flex-col gap-2">
        <h2
          id="quiet-hours-heading"
          className="text-2xl font-medium tracking-tight text-balance"
        >
          {line?.heading ?? " "}
        </h2>
        <p className="text-sm text-balance text-muted-foreground">
          {line?.subline ?? " "}
        </p>
      </div>
    </div>
  );
}

/**
 * The full-page quiet-hours notice: a pause offered when the owner opens
 * Stead inside their window. It locks nothing. "Open Stead anyway" closes
 * it, and "Adjust quiet hours" goes to the Wellbeing settings, where the
 * gate steps aside.
 *
 * It is a native modal dialog, so the browser makes the rest of the page
 * inert and keeps focus inside. Escape does not close it: "Open Stead
 * anyway" is the one way past.
 *
 * @summary the full-page notice shown when Stead opens inside quiet hours
 */
export function QuietHoursNotice({
  onOpenAnyway,
}: {
  onOpenAnyway: () => void;
}) {
  const line = useQuietHoursLine();
  const dialog = useRef<HTMLDialogElement>(null);
  const openAnyway = useRef<HTMLButtonElement>(null);

  // Opens once the line is drawn, so the modal never shows an empty heading.
  const ready = line !== null;

  useEffect(() => {
    if (!ready) return;

    // The gate removes the notice without close(), which skips the browser's
    // focus restore; hand focus back to where the owner was.
    const previous = document.activeElement;

    if (!dialog.current?.open) dialog.current?.showModal();
    openAnyway.current?.focus();

    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [ready]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="quiet-hours-heading"
      onCancel={(event) => event.preventDefault()}
      // Chromium lets Escape close a dialog the page has not yet received a
      // click or key in, even with `cancel` prevented. Reopen it, so
      // "Open Stead anyway" stays the one way past.
      onClose={(event) => {
        if (event.currentTarget.isConnected) event.currentTarget.showModal();
      }}
      className="m-0 h-dvh max-h-none w-dvw max-w-none flex-col items-center overflow-y-auto bg-background p-4 text-foreground open:flex sm:justify-center"
    >
      <NoticeMessage line={line} />
      <div className="w-full max-w-sm sm:mt-6">
        <NoticeActions primary={openAnyway} onOpenAnyway={onOpenAnyway} />
      </div>
    </dialog>
  );
}
