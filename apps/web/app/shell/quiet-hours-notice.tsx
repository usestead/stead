"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { MoonIcon } from "lucide-react";

import { Button, buttonVariants } from "@workspace/ui/components/button";

import { drawQuietHours, greetingName } from "@/lib/greeting";
import { useMe } from "@/lib/services/auth/queries";
import { usePersonalizationQuery } from "@/lib/services/personalization/queries";

export const WELLBEING_PATH = "/settings/wellbeing";

/** The line for this showing, drawn once from the greeting engine for the
 *  name the new-chat greeting would use. It waits for the name, so the
 *  heading never changes under the reader. */
function useQuietHoursLine() {
  const [roll] = useState(Math.random);
  const personalization = usePersonalizationQuery();
  const me = useMe();

  if (personalization.isPending || me.isPending) return null;

  return drawQuietHours(
    greetingName(personalization.data?.preferredName, me.data?.name),
    roll,
  );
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

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    openAnyway.current?.focus();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="quiet-hours-heading"
      onCancel={(event) => event.preventDefault()}
      className="m-0 h-dvh max-h-none w-dvw max-w-none items-center justify-center overflow-y-auto bg-background p-4 text-foreground open:flex"
    >
      <div className="flex w-full max-w-sm flex-col items-center gap-6 text-center">
        <MoonIcon
          aria-hidden="true"
          className="size-10 text-muted-foreground"
        />
        <div className="flex flex-col gap-2">
          <h2
            id="quiet-hours-heading"
            className="text-2xl font-medium tracking-tight text-balance"
          >
            {line?.heading ?? "\u00a0"}
          </h2>
          <p className="text-sm text-balance text-muted-foreground">
            {line?.subline ?? "\u00a0"}
          </p>
        </div>
        <NoticeActions primary={openAnyway} onOpenAnyway={onOpenAnyway} />
      </div>
    </dialog>
  );
}
