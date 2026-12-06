"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { TriangleAlertIcon } from "lucide-react";

import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@workspace/ui/components/alert";
import { buttonVariants } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";

import type { SessionResponsePasswordCheck } from "@/lib/api/generated/models";
import { passwordPath } from "@/lib/services/auth/password-path";
import { useCurrentSession } from "@/lib/services/auth/queries";

const REASONS: Record<NonNullable<SessionResponsePasswordCheck>, string> = {
  too_short: "It is shorter than 15 characters.",
  too_long: "It is longer than 72 bytes.",
  breached: "It appears in known data breaches.",
  context_word:
    "It contains a word from your name, your email, or the service name.",
};

/** The warning for the failed password rule of the current sign-in, or
 *  nothing: while the session loads, after a change, or when it failed. */
function reasonOf(check: SessionResponsePasswordCheck | undefined) {
  return check ? REASONS[check] : undefined;
}

/**
 * Shown over every signed-in page when the password of this sign-in broke a
 * password rule, until the owner changes it.
 *
 * @summary the signed-in shell's warning about a weak sign-in password
 */
export function WeakPasswordBanner() {
  const session = useCurrentSession();
  const reason = reasonOf(session.data?.passwordCheck);
  const onPasswordPage = usePathname() === passwordPath;

  if (reason === undefined) return null;

  return (
    <div className="shrink-0 px-3 pt-3">
      <Alert>
        <TriangleAlertIcon aria-hidden="true" />
        <AlertTitle>Your password is weak</AlertTitle>
        <AlertDescription>{reason} Choose a new one.</AlertDescription>
        {onPasswordPage ? null : (
          <AlertAction>
            <Link
              href={passwordPath}
              className={cn(buttonVariants({ variant: "outline", size: "xs" }))}
            >
              Change password
            </Link>
          </AlertAction>
        )}
      </Alert>
    </div>
  );
}
