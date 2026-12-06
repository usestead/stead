"use client";

import { useState, useSyncExternalStore } from "react";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover";

/** Stands for the viewer's own zone in a `zones` list. */
export const LOCAL_ZONE = "~local";

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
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
    UNITS.find(([, size]) => Math.abs(seconds) >= size) ?? UNITS.at(-1)!;

  return new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(
    Math.round(seconds / size),
    unit,
  );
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

function partsOf(at: number, zone: string, extra: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    hourCycle: "h23",
    ...extra,
  }).formatToParts(at);
}

function pick(parts: Array<Intl.DateTimeFormatPart>, ...types: Array<string>) {
  return types.map((type) => parts.find((p) => p.type === type)?.value);
}

/** `2026-10-11` and `12:00` (or `12:00:05`) in `zone`, whatever the viewer's
 *  locale, so a server and a browser print the same text. */
function dateAndTime(at: number, zone: string, seconds: boolean) {
  const parts = partsOf(at, zone, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: seconds ? "2-digit" : undefined,
  });

  const [year, month, day, hour, minute, second] = pick(
    parts,
    "year",
    "month",
    "day",
    "hour",
    "minute",
    "second",
  );

  const time = [hour, minute, second].filter(Boolean).join(":");

  return { date: `${year}-${month}-${day}`, time };
}

/** The short zone name the label ends with: `UTC`, `GMT+2`, `EDT`. */
function abbreviationOf(at: number, zone: string): string {
  return (
    pick(partsOf(at, zone, { timeZoneName: "short" }), "timeZoneName")[0] ?? ""
  );
}

function offsetOf(at: number, zone: string): string {
  return (
    pick(
      partsOf(at, zone, { timeZoneName: "shortOffset" }),
      "timeZoneName",
    )[0] ?? ""
  );
}

const noSubscription = () => () => {};
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The browser's zone. The server render and the hydrating render read UTC,
 *  so they match; the browser's own zone replaces it right after. */
function useLocalZone(): string {
  return useSyncExternalStore(noSubscription, browserZone, () => "UTC");
}

function ZoneRows({ at, zones }: { at: number; zones: Array<ResolvedZone> }) {
  return (
    <>
      {zones.map(({ zone, local }) => {
        const { date, time } = dateAndTime(at, zone, true);

        return (
          <div key={zone} className="contents">
            <dt className="text-muted-foreground">
              {local ? "Local · " : ""}
              {zone} ({offsetOf(at, zone)})
            </dt>
            <dd className="font-mono">{date}</dd>
            <dd className="font-mono">{time}</dd>
          </div>
        );
      })}
    </>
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
      <p className="font-medium">{relativeLabel(at, now)}</p>
      <dl className="grid grid-cols-[auto_auto_auto] items-baseline gap-x-3 gap-y-1">
        <ZoneRows at={at} zones={zones} />
        <div className="contents">
          <dt className="text-muted-foreground">Epoch (ms)</dt>
          <dd className="col-span-2 font-mono">{at}</dd>
        </div>
      </dl>
    </>
  );
}

/**
 * Timestamp renders one instant as a compact absolute time (`2026-10-11
 * 12:00 UTC`, in the first zone of `zones`) and reveals it in every listed zone,
 * as a relative time, and as epoch milliseconds, in a panel that opens on
 * hover, on keyboard focus, and on tap or Enter. The trigger is a button around a real
 * `<time datetime>`.
 *
 * `zones` entries are IANA names or {@link LOCAL_ZONE}. They are resolved to
 * canonical names and de-duplicated in order, so `["UTC", "Etc/UTC"]` shows
 * one row, and a name the runtime does not know is dropped without a message.
 * Pass an owner-configured zone by adding it to the list.
 *
 * The label uses a fixed layout, not the viewer's locale. When the first zone
 * is `~local`, the server and hydration render UTC and the browser's zone
 * follows at once, so there is no hydration mismatch.
 *
 * @summary for one instant, compact inline, with every zone on demand
 */
export function Timestamp({
  at,
  zones = ["UTC", LOCAL_ZONE],
}: {
  /** The instant: an ISO-8601 string or epoch milliseconds. */
  at: string | number;
  /** The zones to show; the first one labels the trigger. */
  zones?: ReadonlyArray<string>;
}) {
  const local = useLocalZone();
  const [open, setOpen] = useState(false);
  const ms = new Date(at).getTime();
  const resolved = resolveZones(zones, local);

  if (Number.isNaN(ms) || resolved.length === 0)
    return <span>{String(at)}</span>;

  const { date, time } = dateAndTime(ms, resolved[0]!.zone, false);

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
          {date} {time} {abbreviationOf(ms, resolved[0]!.zone)}
        </time>
      </PopoverTrigger>
      <PopoverContent sideOffset={8} className="w-auto min-w-64">
        <TimestampPanel at={ms} zones={resolved} />
      </PopoverContent>
    </Popover>
  );
}
