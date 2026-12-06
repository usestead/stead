"use client";

import { type ReactNode, useId, useState } from "react";
import { formatISO } from "date-fns";

import { Alert, AlertAction, AlertTitle } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible";
import { Skeleton } from "@workspace/ui/components/skeleton";

import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { SettingField } from "@/components/setting-field";
import type { SessionResponse } from "@/lib/api/generated/models";
import {
  useRevokeOtherSessions,
  useSessions,
} from "@/lib/services/auth/queries";
import { deviceLabel } from "./device-label";

/** An ISO-8601 instant in the reader's time zone, with its offset. The
 *  break opportunity after `T` lets a narrow column wrap between date and
 *  time instead of inside either. */
function Timestamp({ at }: { at: string }) {
  const date = new Date(at);

  return (
    <time dateTime={at}>
      {formatISO(date, { representation: "date" })}T<wbr />
      {formatISO(date, { representation: "time" })}
    </time>
  );
}

/** A value the session recorded, or a plain "Not recorded" so a missing
 *  value never reads as data. */
function Recorded({ value, mono }: { value: ReactNode; mono?: boolean }) {
  return value === null ? (
    <span className="text-muted-foreground">Not recorded</span>
  ) : (
    <span className={mono ? "font-mono" : undefined}>{value}</span>
  );
}

/** One moment of the session on one line: its time, then its IP address. */
function MomentLine({
  label,
  at,
  ip,
}: {
  label: string;
  at: string | null;
  ip: string | null;
}) {
  return (
    <div className="flex gap-3">
      <dt className="w-20 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">
        <Recorded value={at === null ? null : <Timestamp at={at} />} />
        {at === null ? null : (
          <>
            {" · "}
            <Recorded value={ip} mono />
          </>
        )}
      </dd>
    </div>
  );
}

/** What the session recorded at one moment: the raw User-Agent, with the
 *  device summary read from it when the other moment summarised differently. */
function UserAgentRecord({
  label,
  userAgent,
  summary,
}: {
  label: string;
  userAgent: string | null;
  /** Present only when it adds to the headline. */
  summary: string | undefined;
}) {
  return (
    <div className="space-y-0.5">
      <dt className="text-muted-foreground">
        {label}
        {summary === undefined ? null : `: ${summary}`}
      </dt>
      <dd className="font-mono wrap-anywhere">
        <Recorded value={userAgent} />
      </dd>
    </div>
  );
}

/** The raw values behind the headline, for a reader who doubts it. */
function SessionDetails({
  session,
  headline,
}: {
  session: SessionResponse;
  headline: string;
}) {
  // The two summaries are worth showing only when they disagree.
  const created = deviceLabel(session.device);
  const active = deviceLabel(session.activityDevice);

  const differ = session.activityUserAgent !== null && created !== active;

  return (
    <Collapsible>
      <CollapsibleTrigger
        render={<Button variant="ghost" size="xs" />}
        aria-label={`Details of ${headline}`}
      >
        Details
      </CollapsibleTrigger>
      <CollapsibleContent>
        <dl className="mt-2 space-y-2 text-xs">
          <UserAgentRecord
            label="Signed in with"
            userAgent={session.userAgent}
            summary={differ ? created : undefined}
          />
          <UserAgentRecord
            label="Last active with"
            userAgent={session.activityUserAgent}
            summary={differ ? active : undefined}
          />
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The device the session names, and the action it can take at the end of
 *  that line (none for the current session). */
function SessionHeading({
  session,
  headline,
  titleId,
  onRevoke,
}: {
  session: SessionResponse;
  headline: string;
  titleId: string;
  onRevoke: () => void;
}) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-2">
        <h3 id={titleId} className="text-sm font-medium wrap-anywhere">
          {headline}
        </h3>
        {session.current ? (
          <Badge variant="secondary">This session</Badge>
        ) : null}
      </div>
      {session.current ? null : (
        <Button
          variant="outline"
          size="sm"
          aria-label={`Sign out session on ${headline}`}
          onClick={onRevoke}
        >
          Sign out
        </Button>
      )}
    </div>
  );
}

/** Every row has the same anatomy: the device it names with its action,
 *  when and from where it was last active and signed in, then its raw
 *  details. */
function SessionRow({
  session,
  onRevoke,
}: {
  session: SessionResponse;
  onRevoke: () => void;
}) {
  const titleId = useId();

  // The newest record of the device: the last activity, else the sign-in.
  const headline = deviceLabel(
    session.activityUserAgent === null
      ? session.device
      : session.activityDevice,
  );

  return (
    <li aria-labelledby={titleId} className="space-y-2 px-4 py-3">
      <SessionHeading
        session={session}
        headline={headline}
        titleId={titleId}
        onRevoke={onRevoke}
      />
      <dl className="space-y-0.5 text-xs">
        <MomentLine
          label="Last active"
          at={session.activityAt}
          ip={session.activityIp}
        />
        <MomentLine label="Signed in" at={session.createdAt} ip={session.ip} />
      </dl>
      <SessionDetails session={session} headline={headline} />
    </li>
  );
}

type Revocation = { kind: "others" } | { kind: "single"; sessionId: string };

type SessionsQuery = ReturnType<typeof useSessions>;

function SessionsUnavailable({ retry }: { retry: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>Could not load sessions.</AlertTitle>
      {/* Centers an xs action on the one-line title. */}
      <AlertAction className="top-1.5">
        <Button variant="outline" size="xs" onClick={retry}>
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
        <Skeleton className="h-28 w-full" aria-label="Loading sessions" />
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
        <div className="overflow-hidden rounded-lg border">
          <ul className="divide-y" aria-label="Active sessions">
            {rows.map((session) => (
              <SessionRow
                key={session.id}
                session={session}
                onRevoke={() => onRevoke(session.id)}
              />
            ))}
          </ul>
        </div>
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
