"use client";

import { Alert, AlertAction, AlertTitle } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Switch } from "@workspace/ui/components/switch";

import {
  DEFAULT_QUIET_HOURS,
  describeDuration,
  formatMinute,
  QUIET_HOURS_MINUTES,
  type QuietHoursBounds,
} from "@/lib/quiet-hours";
import {
  useClearQuietHoursMutation,
  useSetQuietHoursMutation,
} from "@/lib/services/quiet-hours/mutations";
import { useQuietHoursQuery } from "@/lib/services/quiet-hours/queries";

/** One bound's picker. The option equal to the other bound is disabled, so a
 *  window with the same start and end cannot be chosen. */
function MinutePicker({
  label,
  value,
  other,
  onChange,
}: {
  label: string;
  value: number;
  other: number;
  onChange: (minute: number) => void;
}) {
  const items = QUIET_HOURS_MINUTES.map((minute) => ({
    value: minute,
    label: formatMinute(minute),
  }));

  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent aria-label={label}>
        {items.map((item) => (
          <SelectItem
            key={item.value}
            value={item.value}
            disabled={item.value === other}
          >
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The "From [start] to [end]" row, the "next day" hint, and the summary. */
function WindowRow({
  window,
  onChange,
}: {
  window: QuietHoursBounds;
  onChange: (window: QuietHoursBounds) => void;
}) {
  const crossesMidnight = window.endMinute < window.startMinute;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>From</span>
        <MinutePicker
          label="From"
          value={window.startMinute}
          other={window.endMinute}
          onChange={(startMinute) => onChange({ ...window, startMinute })}
        />
        <span>to</span>
        <MinutePicker
          label="To"
          value={window.endMinute}
          other={window.startMinute}
          onChange={(endMinute) => onChange({ ...window, endMinute })}
        />
        {crossesMidnight ? (
          <span className="text-muted-foreground">next day</span>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">
        Every day, {describeDuration(window)}
      </p>
    </div>
  );
}

/** The switch: on sets 23:00 to 07:00, off deletes the window. */
function QuietHoursSwitch({ on }: { on: boolean }) {
  const set = useSetQuietHoursMutation();
  const clear = useClearQuietHoursMutation();

  return (
    <Switch
      aria-label="Quiet hours"
      checked={on}
      onCheckedChange={(checked) => {
        if (checked) set.mutate(DEFAULT_QUIET_HOURS);
        else clear.mutate();
      }}
    />
  );
}

/** What sits under the header: the load error, the placeholder, or the row. */
function WellbeingBody() {
  const { data, isPending, isError, refetch } = useQuietHoursQuery();
  const set = useSetQuietHoursMutation();

  if (isError && !data) {
    return (
      <CardContent>
        <Alert variant="destructive">
          <AlertTitle>Could not load your quiet hours.</AlertTitle>
          <AlertAction>
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          </AlertAction>
        </Alert>
      </CardContent>
    );
  }

  if (isPending) {
    return (
      <CardContent>
        <Skeleton className="h-8 w-full" />
      </CardContent>
    );
  }

  if (!data?.window) return null;

  return (
    <CardContent>
      <WindowRow window={data.window} onChange={(next) => set.mutate(next)} />
    </CardContent>
  );
}

/**
 * The owner's quiet-hours window: one switch, and when it is on one row for
 * the start and the end. Every change saves at once, with a toast, and rolls
 * back if the save fails. Switching on sets 23:00 to 07:00, and switching off
 * deletes the window with no draft kept.
 *
 * @summary for the owner's quiet-hours window
 */
export function WellbeingSection() {
  const { data } = useQuietHoursQuery();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Quiet hours</CardTitle>
        <CardDescription>
          Get a reminder to step away when you open Stead in this window. You
          can open Stead anyway.
        </CardDescription>
        {data === undefined ? null : (
          <CardAction>
            <QuietHoursSwitch on={data.window !== null} />
          </CardAction>
        )}
      </CardHeader>
      <WellbeingBody />
    </Card>
  );
}
