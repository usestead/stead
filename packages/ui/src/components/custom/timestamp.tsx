"use client";

import { useState, useSyncExternalStore } from "react";

import { Badge } from "@workspace/ui/components/badge";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover";

/** Stands for the viewer's own zone in a `zones` list. */
export const LOCAL_ZONE = "~local";

const MINUTE = 60_000;
const DAY = 86_400_000;

type Locale = string | undefined;

const RELATIVE_UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["day", 86_400],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
];

/** "4 minutes ago" or "in 2 days", from the largest unit that fits. */
export function relativeLabel(at: number, now: number): string {
  const seconds = Math.round((at - now) / 1000);

  const [unit, size] =
    RELATIVE_UNITS.find(([, size]) => Math.abs(seconds) >= size) ??
    RELATIVE_UNITS.at(-1)!;

  return new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(
    Math.round(seconds / size),
    unit,
  );
}

/** "3 days, 4 hours, 57 minutes ago": the largest unit and the two after it,
 *  zeros left out. */
export function preciseRelativeLabel(at: number, now: number): string {
  let rest = Math.abs(Math.round((now - at) / 1000));

  if (rest === 0) return "just now";

  const counts = RELATIVE_UNITS.map(([unit, size]) => {
    const count = Math.floor(rest / size);

    rest -= count * size;

    return { unit, count };
  });

  const first = counts.findIndex(({ count }) => count > 0);

  const text = counts
    .slice(first, first + 3)
    .flatMap(({ unit, count }) =>
      count > 0
        ? [
            new Intl.NumberFormat("en", {
              style: "unit",
              unit,
              unitDisplay: "long",
            }).format(count),
          ]
        : [],
    )
    .join(", ");

  return at > now ? `in ${text}` : `${text} ago`;
}

function canonicalZone(zone: string): string | null {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions()
      .timeZone;
  } catch {
    return null;
  }
}

export type ResolvedZone = {
  /** The canonical IANA name. */
  zone: string;
  /** Whether the viewer's own zone is this one, however it was listed. */
  local: boolean;
};

/** The canonical IANA names of `zones`, first occurrence first. `~local`
 *  is `local`; aliases such as `Etc/UTC` collapse into their canonical
 *  name; a name the runtime does not know is dropped. A zone is marked
 *  `local` when `~local`, or an entry naming the same zone, listed it. */
export function resolveZones(
  zones: ReadonlyArray<string>,
  local: string,
): Array<ResolvedZone> {
  const home = canonicalZone(local);
  const found = new Map<string, boolean>();

  for (const entry of zones) {
    const zone = canonicalZone(entry === LOCAL_ZONE ? local : entry);

    if (zone !== null)
      found.set(zone, (found.get(zone) ?? false) || zone === home);
  }

  return [...found].map(([zone, isLocal]) => ({ zone, local: isLocal }));
}

/** The calendar day of `at` in `zone`, as `2026-10-11`. */
function dayOf(at: number, zone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(at);
}

function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10);
}

function format(
  at: number,
  zone: string,
  options: Intl.DateTimeFormatOptions,
  locale?: Locale,
) {
  return new Intl.DateTimeFormat(locale, { timeZone: zone, ...options }).format(
    at,
  );
}

/** A clock time in `zone`: "09:12" on a 24-hour clock, "9:12 AM" on a 12-hour
 *  one, with `seconds` when asked. */
function clock(at: number, zone: string, seconds: boolean, locale?: Locale) {
  const twelve = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
  }).resolvedOptions().hour12;

  return format(
    at,
    zone,
    {
      hour: twelve ? "numeric" : "2-digit",
      minute: "2-digit",
      second: seconds ? "2-digit" : undefined,
    },
    locale,
  );
}

/** The viewer-local reading: "just now", "12 min ago", "Today, 14:02",
 *  "Yesterday, 09:12", "Oct 11, 14:00", or "Oct 11, 2025". */
export function naturalLabel(
  at: number,
  now: number,
  zone: string,
  locale?: Locale,
): string {
  const minutes = Math.floor(Math.abs(now - at) / MINUTE);

  if (minutes < 1) return "just now";

  if (minutes < 60)
    return at < now ? `${minutes} min ago` : `in ${minutes} min`;

  const today = dayOf(now, zone);
  const day = dayOf(at, zone);
  const time = clock(at, zone, false, locale);

  const named = [
    [shiftDay(today, -1), "Yesterday"],
    [today, "Today"],
    [shiftDay(today, 1), "Tomorrow"],
  ].find(([name]) => name === day);

  if (named) return `${named[1]}, ${time}`;

  const sameYear = day.slice(0, 4) === today.slice(0, 4);

  const date = format(
    at,
    zone,
    { month: "short", day: "numeric", year: sameYear ? undefined : "numeric" },
    locale,
  );

  return sameYear ? `${date}, ${time}` : date;
}

/** `2026-10-11 12:00 UTC` in `zone`, whatever the viewer's locale, so a
 *  server and a browser print the same text. */
function absoluteLabel(at: number, zone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).formatToParts(at);

  const part = (type: string) => parts.find((p) => p.type === type)?.value;

  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")} ${part("timeZoneName")}`;
}

/** The short offset of `zone` at `at`: `GMT+2`; `UTC` for UTC. */
function offsetOf(at: number, zone: string): string {
  if (zone === "UTC") return "UTC";

  const parts = new Intl.DateTimeFormat("en", {
    timeZone: zone,
    timeZoneName: "shortOffset",
  }).formatToParts(at);

  return parts.find((p) => p.type === "timeZoneName")?.value ?? "";
}

const TICK = 15_000;
const noSubscription = () => () => {};

function subscribeToTicks(onTick: () => void) {
  const id = setInterval(onTick, TICK / 3);

  return () => clearInterval(id);
}

/** The current time, in steps of 15 seconds, or `null` during the server
 *  and hydrating renders, so they agree and the browser's time follows. */
function useNow(live: boolean): number | null {
  return useSyncExternalStore(
    live ? subscribeToTicks : noSubscription,
    () => Math.floor(Date.now() / TICK) * TICK,
    () => null,
  );
}

/** The browser's zone; UTC while rendering on the server and hydrating. */
function useLocalZone(): string {
  return useSyncExternalStore(
    noSubscription,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => "UTC",
  );
}

/** One zone, on the panel's shared grid: its offset badge, its date (with
 *  the "Local" tag after it), and its time. */
function ZoneRow({ at, zone, local }: { at: number } & ResolvedZone) {
  return (
    <li
      title={local ? `${zone} (local)` : zone}
      className="col-span-3 grid grid-cols-subgrid items-center"
    >
      <Badge variant="secondary" className="font-mono">
        {offsetOf(at, zone)}
      </Badge>
      <span className="sr-only">{zone}</span>
      <span className="whitespace-nowrap">
        {format(at, zone, { dateStyle: "long" })}
        {local ? <span className="text-muted-foreground"> · Local</span> : null}
      </span>
      <span className="text-right font-mono tabular-nums">
        {clock(at, zone, true)}
      </span>
    </li>
  );
}

/** The open panel. It mounts on open, so its clock starts then. */
function TimestampPanel({
  at,
  zones,
}: {
  at: number;
  zones: Array<ResolvedZone>;
}) {
  const [now] = useState(() => Date.now());

  return (
    <>
      <p className="text-muted-foreground">{preciseRelativeLabel(at, now)}</p>
      <ul className="grid grid-cols-[auto_1fr_auto] gap-x-2 gap-y-2">
        {zones.map((zone) => (
          <ZoneRow key={zone.zone} at={at} {...zone} />
        ))}
      </ul>
      <p className="flex justify-between gap-2 border-t pt-3 text-muted-foreground">
        Unix ms
        <span className="font-mono text-foreground tabular-nums">{at}</span>
      </p>
    </>
  );
}

type TimestampFormat = "natural" | "relative" | "absolute";

function triggerLabel(
  how: TimestampFormat,
  at: number,
  first: string,
  clock: { now: number | null; local: string },
): string {
  const { now, local } = clock;

  if (now === null || how === "absolute") return absoluteLabel(at, first);

  return how === "relative"
    ? relativeLabel(at, now)
    : naturalLabel(at, now, local);
}

/**
 * Timestamp renders one instant inline and reveals it in every listed zone in
 * a panel that opens on hover, on keyboard focus, and on tap or Enter. The
 * trigger is a button around a real `<time datetime>`.
 *
 * `format` picks the inline text: `natural` (the default) reads in the
 * viewer's zone as "12 min ago", "Today, 14:02" or "Oct 11, 2025"; `relative`
 * reads "4 minutes ago"; both stay current as time passes. `absolute` reads
 * `2026-10-11 12:00 UTC` in the first zone of `zones`.
 *
 * The panel lists the precise age, each zone as an offset, a long date and a
 * clock time, and the epoch milliseconds. `zones` entries are IANA names or
 * {@link LOCAL_ZONE}; they are resolved to canonical names and de-duplicated
 * in order, so `["UTC", "Etc/UTC"]` shows one row, and a name the runtime does
 * not know is dropped without a message. Pass an owner-configured zone by
 * adding it to the list.
 *
 * The viewer's zone and clock are known only in the browser. The server
 * render and hydration print the absolute reading in UTC, and the browser's
 * reading replaces it at once, so nothing mismatches.
 *
 * @summary for one instant, compact inline, with every zone on demand
 */
export function Timestamp({
  at,
  format: how = "natural",
  zones = ["UTC", LOCAL_ZONE],
}: {
  /** The instant: an ISO-8601 string or epoch milliseconds. */
  at: string | number;
  /** The inline reading. */
  format?: TimestampFormat;
  /** The zones of the panel; the first one labels an `absolute` trigger. */
  zones?: ReadonlyArray<string>;
}) {
  const [open, setOpen] = useState(false);
  const local = useLocalZone();
  const now = useNow(how !== "absolute");
  const ms = new Date(at).getTime();
  const resolved = resolveZones(zones, local);

  if (Number.isNaN(ms) || resolved.length === 0)
    return <span>{String(at)}</span>;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        openOnHover
        onFocus={(event) => {
          // A keyboard arrival opens it; a click's own toggle does the rest.
          if (event.currentTarget.matches(":focus-visible")) setOpen(true);
        }}
        className="cursor-default underline decoration-dotted underline-offset-2"
      >
        <time dateTime={new Date(ms).toISOString()}>
          {triggerLabel(how, ms, resolved[0]!.zone, { now, local })}
        </time>
      </PopoverTrigger>
      <PopoverContent
        sideOffset={8}
        // The panel has no control to land on, so focus stays on the trigger.
        initialFocus={false}
        aria-label="Timestamp details"
        className="w-88 gap-3 p-3"
      >
        <TimestampPanel at={ms} zones={resolved} />
      </PopoverContent>
    </Popover>
  );
}
