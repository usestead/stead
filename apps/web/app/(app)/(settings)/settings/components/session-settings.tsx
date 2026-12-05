"use client";

import { useState } from "react";

import { Alert, AlertAction, AlertTitle } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";

import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { SettingField } from "@/components/setting-field";
import type { SessionResponse } from "@/lib/api/generated/models";
import {
  useRevokeOtherSessions,
  useSessions,
} from "@/lib/services/auth/queries";

function SessionDetails({
  label,
  at,
  ip,
  agent,
}: {
  label: string;
  at: string | null;
  ip: string | null;
  agent: string | null;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-sm font-medium">{label}</p>
      <dl className="space-y-1 text-sm text-muted-foreground">
        <div>
          <dt className="inline">Time </dt>
          <dd className="inline">
            {at ? (
              <time dateTime={at}>{new Date(at).toLocaleString()}</time>
            ) : (
              "Not recorded"
            )}
          </dd>
        </div>
        <div>
          <dt className="inline">IP address </dt>
          <dd className="inline">{ip ?? "Not recorded"}</dd>
        </div>
        <div className="wrap-anywhere">
          <dt className="inline">User-Agent </dt>
          <dd className="inline">{agent ?? "Not recorded"}</dd>
        </div>
      </dl>
    </div>
  );
}

function SessionRecords({ session }: { session: SessionResponse }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <SessionDetails
        label="Created"
        at={session.createdAt}
        ip={session.ip}
        agent={session.userAgent}
      />
      <SessionDetails
        label="Last recorded activity"
        at={session.activityAt}
        ip={session.activityIp}
        agent={session.activityUserAgent}
      />
    </div>
  );
}

function SessionRow({
  session,
  number,
  onRevoke,
}: {
  session: SessionResponse;
  number: number;
  onRevoke: () => void;
}) {
  return (
    <li className="space-y-3 py-3">
      <div className="flex items-center justify-between gap-4">
        {session.current ? (
          <Badge variant="secondary">This session</Badge>
        ) : (
          <>
            <span className="text-sm font-medium">Session {number}</span>
            <Button
              variant="outline"
              size="sm"
              aria-label={`Sign out session ${number}`}
              onClick={onRevoke}
            >
              Sign out
            </Button>
          </>
        )}
      </div>
      <SessionRecords session={session} />
    </li>
  );
}

type Revocation = { kind: "others" } | { kind: "single"; sessionId: string };

type SessionsQuery = ReturnType<typeof useSessions>;

function SessionsUnavailable({ retry }: { retry: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>Could not load sessions.</AlertTitle>
      <AlertAction>
        <Button variant="outline" size="sm" onClick={retry}>
          Retry sessions
        </Button>
      </AlertAction>
    </Alert>
  );
}

function SessionList({
  sessions,
  onRevoke,
}: {
  sessions: SessionsQuery;
  onRevoke: (id: string) => void;
}) {
  const rows = sessions.data ?? [];

  return (
    <>
      {sessions.isPending && (
        <Skeleton className="h-16 w-full" aria-label="Loading sessions" />
      )}
      {sessions.isError && (
        <SessionsUnavailable retry={() => void sessions.refetch()} />
      )}
      {sessions.isSuccess && rows.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No active sessions to show.
        </p>
      )}
      {rows.length > 0 && (
        <ul className="divide-y border-y" aria-label="Active sessions">
          {rows.map((session, index) => (
            <SessionRow
              key={session.id}
              session={session}
              number={index + 1}
              onRevoke={() => onRevoke(session.id)}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function RevokeConfirmation({
  target,
  revoke,
  close,
}: {
  target: Revocation | null;
  revoke: ReturnType<typeof useRevokeOtherSessions>;
  close: () => void;
}) {
  const bulk = target?.kind === "others";

  return (
    <ConfirmDeleteDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={bulk ? "Sign out other sessions?" : "Sign out this other session?"}
      description={
        bulk
          ? "Other browsers and devices will need to sign in again. This session stays signed in."
          : "The browser or device using that session will need to sign in again."
      }
      confirmLabel={bulk ? "Sign out other sessions" : "Sign out session"}
      isPending={revoke.isPending}
      onConfirm={() => {
        if (!target) return;
        revoke.mutate(target.kind === "single" ? target.sessionId : null, {
          onSettled: close,
        });
      }}
    />
  );
}

function RevocationError() {
  return (
    <Alert variant="destructive">
      <AlertTitle>
        Could not sign out the selected sessions. Try again.
      </AlertTitle>
    </Alert>
  );
}

export function SessionSettings() {
  const sessions = useSessions();
  const revoke = useRevokeOtherSessions();
  const [target, setTarget] = useState<Revocation | null>(null);
  const hasOthers = sessions.data?.some((session) => !session.current);

  const requestConfirmation = (next: Revocation) => {
    revoke.reset();
    setTarget(next);
  };

  return (
    <SettingField
      label="Sessions"
      description="Review where you're signed in."
      action={
        <Button
          variant="outline"
          size="sm"
          disabled={!hasOthers}
          onClick={() => requestConfirmation({ kind: "others" })}
        >
          Sign out other sessions
        </Button>
      }
      feedback={revoke.isError && <RevocationError />}
    >
      <SessionList
        sessions={sessions}
        onRevoke={(sessionId) =>
          requestConfirmation({ kind: "single", sessionId })
        }
      />
      <RevokeConfirmation
        target={target}
        revoke={revoke}
        close={() => setTarget(null)}
      />
    </SettingField>
  );
}
