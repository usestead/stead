"use client";

import Link from "next/link";

import { Alert, AlertAction, AlertTitle } from "@workspace/ui/components/alert";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { cn } from "@workspace/ui/lib/utils";

import { SettingField } from "@/components/setting-field";
import { passwordPath } from "@/lib/services/auth/password-path";
import { useMe } from "@/lib/services/auth/queries";
import { SessionSettings } from "./session-settings";

/** A read-only account value at the end of its label's line. */
function ProfileValue({
  label,
  value,
}: {
  label: string;
  value: string | null | undefined;
}) {
  return (
    <SettingField
      label={label}
      action={
        <span className="text-sm break-all text-muted-foreground">
          {value ?? "Not set"}
        </span>
      }
    />
  );
}

function Profile() {
  const me = useMe();

  if (me.isPending) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-5 w-64" />
      </div>
    );
  }

  // Without this, a failed read would show "Not set" for both lines, as if
  // the account had no name or email.
  if (me.isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Could not load your account.</AlertTitle>
        {/* Centers an xs action on the one-line title. */}
        <AlertAction className="top-1.5">
          <Button variant="outline" size="xs" onClick={() => void me.refetch()}>
            Try again
          </Button>
        </AlertAction>
      </Alert>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <ProfileValue label="Name" value={me.data?.name} />
      <ProfileValue label="Email" value={me.data?.email} />
    </div>
  );
}

export function AccountSection() {
  return (
    <>
      <Card>
        <CardContent>
          <Profile />
        </CardContent>
      </Card>
      <div className="space-y-3">
        <h2 className="text-base font-semibold">Security</h2>
        <Card>
          <CardContent>
            <div className="flex flex-col gap-6">
              <SettingField
                label="Password"
                description="Change the password you sign in with."
                action={
                  <Link
                    href={passwordPath}
                    // `cn` resolves the base `border-transparent` against
                    // the variant's border, as `Button` itself does.
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                    )}
                  >
                    Change password
                  </Link>
                }
              />
              <SessionSettings />
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
