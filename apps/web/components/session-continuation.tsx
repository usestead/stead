"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";

import { Alert, AlertAction, AlertTitle } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { confirmBrowserSession } from "@/lib/api/fetch";

export function SessionContinuation() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let active = true;
    startTransition(async () => {
      const session = await confirmBrowserSession();

      if (active && session.kind === "valid") router.refresh();
    });

    return () => {
      active = false;
    };
  }, [router]);

  return (
    <Alert>
      <AlertTitle>
        {pending ? "Checking your session…" : "Could not load this page."}
      </AlertTitle>
      {!pending && (
        <AlertAction>
          <Button
            size="sm"
            variant="outline"
            onClick={() => window.location.reload()}
          >
            Try again
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}
