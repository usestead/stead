"use client";

import { type ReactNode, useId, useState } from "react";
import { formatISO } from "date-fns";

import { Alert, AlertAction, AlertTitle } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";

import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { SettingField } from "@/components/setting-field";
import type { SessionResponse } from "@/lib/api/generated/models";
import {
  useRevokeOtherSessions,
  useSessions,
} from "@/lib/services/auth/queries";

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

/** A recorded value in monospace, or a plain "Not recorded" so a missing
 *  value never reads as data. */
function RecordedValue({ value }: { value: ReactNode }) {
  return (
    <td className="py-0.5 pr-3 align-top font-mono wrap-anywhere">
      {value ?? (
        <span className="font-sans text-muted-foreground">Not recorded</span>
      )}
    </td>
  );
}

function RecordRow({
  label,
  created,
  activity,
}: {
  label: string;
  created: ReactNode;
  activity: ReactNode;
}) {
  return (
    <tr>
      <th
        scope="row"
        className="py-0.5 pr-3 text-left align-top font-normal text-muted-foreground"
      >
        {label}
      </th>
      <RecordedValue value={created} />
      <RecordedValue value={activity} />
    </tr>
  );
}

const RECORDS = ["Created", "Last recorded activity"];

/** One visible heading row for the whole list, hidden from assistive
 *  technology because each session's table names its own columns. Its
 *  `w-20` spacer matches the label column in `SessionRecords`, and the two
 *  record headings split the rest evenly, as that fixed table layout does. */
function RecordHeadings() {
  return (
    <div
      aria-hidden="true"
      className="flex border-b bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground"
    >
      <span className="w-20 shrink-0" />
      {RECORDS.map((record) => (
        <span key={record} className="flex-1 pr-3">
          {record}
        </span>
      ))}
    </div>
  );
}

/** The column names, for assistive technology only: the list shows them
 *  once in `RecordHeadings`. */
function SessionRecordsHead() {
  return (
    <thead>
      <tr>
        <th scope="col">
          <span className="sr-only">Detail</span>
        </th>
        {RECORDS.map((record) => (
          <th key={record} scope="col">
            <span className="sr-only">{record}</span>
          </th>
        ))}
      </tr>
    </thead>
  );
}

/** Creation and last recorded activity as two columns of one table, so the
 *  same attribute of both records sits on one line. */
function SessionRecords({
  session,
  labelledBy,
}: {
  session: SessionResponse;
  labelledBy: string;
}) {
  return (
    <table aria-labelledby={labelledBy} className="w-full table-fixed text-xs">
      <colgroup>
        <col className="w-20" />
        <col />
        <col />
      </colgroup>
      <SessionRecordsHead />
      <tbody>
        <RecordRow
          label="Time"
          created={<Timestamp at={session.createdAt} />}
          activity={
            session.activityAt === null ? null : (
              <Timestamp at={session.activityAt} />
            )
          }
        />
        <RecordRow
          label="IP address"
          created={session.ip}
          activity={session.activityIp}
        />
        <RecordRow
          label="User-Agent"
          created={session.userAgent}
          activity={session.activityUserAgent}
        />
      </tbody>
    </table>
  );
}

/** Every row has the same anatomy: its name, the action it can take at the
 *  end of that line (none for the current session), then its records. */
function SessionRow({
  session,
  number,
  onRevoke,
}: {
  session: SessionResponse;
  number: number;
  onRevoke: () => void;
}) {
  const titleId = useId();

  return (
    <li className="space-y-1 px-4 py-3">
      <div className="flex min-h-7 items-center justify-between gap-4">
        <h3 id={titleId} className="text-sm font-medium">
          {session.current ? "This session" : `Session ${number}`}
        </h3>
        {session.current ? null : (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Sign out session ${number}`}
            onClick={onRevoke}
          >
            Sign out
          </Button>
        )}
      </div>
      <SessionRecords session={session} labelledBy={titleId} />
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
          <RecordHeadings />
          <ul className="divide-y" aria-label="Active sessions">
            {rows.map((session, index) => (
              <SessionRow
                key={session.id}
                session={session}
                number={index + 1}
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
