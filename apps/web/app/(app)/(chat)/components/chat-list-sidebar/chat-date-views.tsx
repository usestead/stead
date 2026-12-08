"use client";

import * as React from "react";

import { Button } from "@workspace/ui/components/button";
import {
  SidebarGroup,
  SidebarGroupLabel,
} from "@workspace/ui/components/sidebar";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@workspace/ui/components/toggle-group";
import { cn } from "@workspace/ui/lib/utils";
import {
  addMonths,
  addWeeks,
  addYears,
  format,
  isSameDay,
  isSameMonth,
} from "date-fns";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";

import type { ChatResponse } from "@/lib/services/chat/queries";

import {
  type ChatRowProps,
  ChatGroupRows,
} from "../transcript/chat-time-groups";
import {
  DATE_VIEWS,
  type DateView,
  type DateViewControlProps,
} from "../chat-list-view";
import { SidebarRowSkeletons } from "../sidebar-row-skeletons";
import {
  dayCount,
  dayKey,
  groupChatsByDay,
  intensity,
  type Intensity,
  monthCount,
  monthWeeks,
  weekDays,
  yearMonths,
} from "./chat-calendar";

const VIEW_LABELS: Record<DateView, string> = {
  list: "List",
  week: "Week",
  month: "Month",
  year: "Year",
};

/** The segmented List / Week / Month / Year control above the chat list. */
export function DateViewSwitcher({ view, onViewChange }: DateViewControlProps) {
  return (
    <div className="px-2 pt-1">
      <ToggleGroup
        aria-label="Chat list layout"
        value={[view]}
        onValueChange={(next) => {
          // Pressing the pressed item empties the group; the view stays.
          const picked = DATE_VIEWS.find((candidate) => candidate === next[0]);

          if (picked) onViewChange(picked);
        }}
        variant="outline"
        size="sm"
        spacing={0}
        className="w-full"
      >
        {DATE_VIEWS.map((value) => (
          <ToggleGroupItem key={value} value={value} className="flex-1">
            {VIEW_LABELS[value]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

function chatCount(count: number) {
  return `${count} ${count === 1 ? "chat" : "chats"}`;
}

function PeriodNav({
  label,
  onShift,
}: {
  label: string;
  onShift: (step: 1 | -1) => void;
}) {
  return (
    <div className="flex items-center gap-1 px-2 pt-2">
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        onClick={() => onShift(-1)}
      >
        <ChevronLeftIcon />
        <span className="sr-only">Previous</span>
      </Button>
      <span
        aria-live="polite"
        className="flex-1 text-center text-sm font-medium tabular-nums"
      >
        {label}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        onClick={() => onShift(1)}
      >
        <ChevronRightIcon />
        <span className="sr-only">Next</span>
      </Button>
    </div>
  );
}

const MAX_DOTS = 3;

/** A dot per Chat, up to a cap. */
function ActivityDots({ count }: { count: number }) {
  return (
    <span className="flex h-1 gap-0.5">
      {Array.from({ length: Math.min(count, MAX_DOTS) }, (_, index) => (
        <span key={index} className="size-1 rounded-full bg-current" />
      ))}
    </span>
  );
}

/** The fill of a day cell that carries its number: light enough that the
 *  number stays legible at every level. */
const DAY_FILL: Record<Intensity, string> = {
  0: "",
  1: "bg-sidebar-accent",
  2: "bg-sidebar-foreground/10",
  3: "bg-sidebar-foreground/20",
  4: "bg-sidebar-foreground/30",
};

/** Today is filled solid; every other day is filled by its count. */
function dayCellClass(
  day: Date,
  count: number,
  selected: boolean,
  interactive: boolean,
) {
  return cn(
    "flex h-9 w-full flex-col items-center justify-center gap-0.5 rounded-md text-xs tabular-nums outline-none",
    count > 0 && "font-medium",
    isSameDay(day, new Date())
      ? "bg-primary text-primary-foreground"
      : DAY_FILL[intensity(count)],
    selected && "ring-2 ring-sidebar-ring",
    interactive &&
      "hover:ring-1 hover:ring-sidebar-ring focus-visible:ring-2 focus-visible:ring-sidebar-ring",
  );
}

/** One day of the week strip or month grid: its number over a dot per Chat,
 *  up to a cap, on a fill by count. A button only where it has somewhere to
 *  go. */
function DayCell({
  day,
  count,
  selected = false,
  onSelect,
}: {
  day: Date;
  count: number;
  selected?: boolean;
  onSelect?: () => void;
}) {
  const className = dayCellClass(day, count, selected, onSelect !== undefined);

  const content = (
    <>
      <span>{format(day, "d")}</span>
      <ActivityDots count={count} />
    </>
  );

  if (!onSelect) return <div className={className}>{content}</div>;

  return (
    <button
      type="button"
      className={className}
      aria-pressed={selected}
      aria-label={`${format(day, "EEEE d MMMM")}, ${chatCount(count)}`}
      onClick={onSelect}
    >
      {content}
    </button>
  );
}

function WeekdayHeader({ anchor }: { anchor: Date }) {
  return (
    <>
      {weekDays(anchor).map((day) => (
        <span
          key={dayKey(day)}
          aria-hidden
          className="text-center text-xs text-muted-foreground"
        >
          {format(day, "EEEEE")}
        </span>
      ))}
    </>
  );
}

type DayChats = ReadonlyMap<string, Array<ChatResponse>>;

/** One day's Chats under its heading, each row with its time of day. */
function DaySection({
  day,
  chats,
  rowProps,
}: {
  day: Date;
  chats: Array<ChatResponse>;
  rowProps: ChatRowProps;
}) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel>
        {format(day, "EEEE d MMMM")}
        <span className="ml-auto tabular-nums">{chats.length}</span>
      </SidebarGroupLabel>
      <ChatGroupRows
        chats={chats}
        rowProps={rowProps}
        pinned={false}
        showTime
      />
    </SidebarGroup>
  );
}

function EmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-4 py-3 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

type ViewProps = {
  calendar: CalendarState;
  byDay: DayChats;
  rowProps: ChatRowProps;
  loading: boolean;
};

/** The Monday-to-Sunday strip, then each day with Chats, newest first. */
function WeekView({ calendar, byDay, rowProps, loading }: ViewProps) {
  const days = weekDays(calendar.cursor);
  const activeDays = days.filter((day) => dayCount(byDay, day) > 0).reverse();

  return (
    <>
      <div className="grid grid-cols-7 gap-1 px-2 pt-2">
        <WeekdayHeader anchor={calendar.cursor} />
        {days.map((day) => (
          <DayCell key={dayKey(day)} day={day} count={dayCount(byDay, day)} />
        ))}
      </div>
      {loading && <SidebarRowSkeletons />}
      {!loading && activeDays.length === 0 && (
        <EmptyNote>No chats this week.</EmptyNote>
      )}
      {activeDays.map((day) => (
        <DaySection
          key={dayKey(day)}
          day={day}
          chats={byDay.get(dayKey(day)) ?? []}
          rowProps={rowProps}
        />
      ))}
    </>
  );
}

/** The month as whole weeks; the neighbors' days are dimmed and inert. */
function MonthGrid({
  calendar,
  byDay,
}: {
  calendar: CalendarState;
  byDay: DayChats;
}) {
  const { cursor, selected } = calendar;

  return (
    <div className="grid grid-cols-7 gap-1 px-2 pt-2">
      <WeekdayHeader anchor={cursor} />
      {monthWeeks(cursor)
        .flat()
        .map((day) =>
          isSameMonth(day, cursor) ? (
            <DayCell
              key={dayKey(day)}
              day={day}
              count={dayCount(byDay, day)}
              selected={selected !== null && isSameDay(day, selected)}
              onSelect={() => calendar.select(day)}
            />
          ) : (
            <span
              key={dayKey(day)}
              aria-hidden
              className="flex h-9 items-center justify-center text-xs text-muted-foreground/50"
            >
              {format(day, "d")}
            </span>
          ),
        )}
    </div>
  );
}

/** The month grid, then the selected day's Chats. */
function MonthView({ calendar, byDay, rowProps, loading }: ViewProps) {
  const { selected } = calendar;
  const selectedChats = selected ? byDay.get(dayKey(selected)) : undefined;

  return (
    <>
      <MonthGrid calendar={calendar} byDay={byDay} />
      {loading && <SidebarRowSkeletons />}
      {!loading && selected === null && (
        <EmptyNote>Select a day to see its chats.</EmptyNote>
      )}
      {!loading && selected !== null && !selectedChats && (
        <EmptyNote>No chats on {format(selected, "EEEE d MMMM")}.</EmptyNote>
      )}
      {selected !== null && selectedChats && (
        <DaySection day={selected} chats={selectedChats} rowProps={rowProps} />
      )}
    </>
  );
}

/** The fill of a heatmap square, which carries no number. */
const HEAT_FILL: Record<Intensity, string> = {
  0: "bg-sidebar-accent",
  1: "bg-sidebar-foreground/25",
  2: "bg-sidebar-foreground/50",
  3: "bg-sidebar-foreground/75",
  4: "bg-sidebar-foreground",
};

function HeatCell({
  day,
  count,
  onOpen,
}: {
  day: Date;
  count: number;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className={cn(
        "aspect-square w-full rounded-xs outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
        HEAT_FILL[intensity(count)],
      )}
      aria-label={`${format(day, "d MMMM yyyy")}, ${chatCount(count)}`}
      onClick={onOpen}
    />
  );
}

/** One month of the year: its name and total, which open the month, over a
 *  square per day, which opens that day. */
function MonthHeatmap({
  month,
  byDay,
  calendar,
}: {
  month: Date;
  byDay: DayChats;
  calendar: CalendarState;
}) {
  const total = monthCount(byDay, month);

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <button
        type="button"
        className="flex items-baseline justify-between rounded-sm px-0.5 text-xs outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        aria-label={`${format(month, "MMMM yyyy")}, ${chatCount(total)}`}
        onClick={() => calendar.openMonth(month)}
      >
        <span className="font-medium">{format(month, "MMM")}</span>
        <span className="text-muted-foreground tabular-nums">{total}</span>
      </button>
      <div className="grid grid-cols-7 gap-0.5">
        {monthWeeks(month)
          .flat()
          .map((day) =>
            isSameMonth(day, month) ? (
              <HeatCell
                key={dayKey(day)}
                day={day}
                count={dayCount(byDay, day)}
                onOpen={() => calendar.openDay(day)}
              />
            ) : (
              <span key={dayKey(day)} aria-hidden />
            ),
          )}
      </div>
    </div>
  );
}

function YearView({ calendar, byDay }: ViewProps) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-3 px-3 pt-3">
      {yearMonths(calendar.cursor).map((month) => (
        <MonthHeatmap
          key={dayKey(month)}
          month={month}
          byDay={byDay}
          calendar={calendar}
        />
      ))}
    </div>
  );
}

type CalendarView = Exclude<DateView, "list">;

const SHIFT = { week: addWeeks, month: addMonths, year: addYears } as const;

function periodLabel(view: CalendarView, cursor: Date) {
  if (view === "year") return format(cursor, "yyyy");

  if (view === "month") return format(cursor, "MMMM yyyy");

  const [first, , , , , , last] = weekDays(cursor);

  return `${format(first!, "d MMM")} – ${format(last!, "d MMM yyyy")}`;
}

type CalendarState = ReturnType<typeof useCalendar>;

/** The period on screen and the Month view's selected day. Both start on
 *  today; moving to another period clears the selection. */
function useCalendar(
  view: CalendarView,
  onViewChange: (view: DateView) => void,
) {
  const [cursor, setCursor] = React.useState(() => new Date());
  const [selected, setSelected] = React.useState<Date | null>(() => new Date());

  return {
    cursor,
    selected,
    select: setSelected,
    shift: (step: 1 | -1) => {
      setCursor((current) => SHIFT[view](current, step));
      setSelected(null);
    },
    openMonth: (month: Date) => {
      setCursor(month);
      setSelected(null);
      onViewChange("month");
    },
    openDay: (day: Date) => {
      setCursor(day);
      setSelected(day);
      onViewChange("month");
    },
  };
}

const VIEWS = { week: WeekView, month: MonthView, year: YearView } as const;

/**
 * The Week, Month, and Year layouts of the chat list: the Chats the List
 * view would show, placed on the local date of their last update. It stays
 * mounted while the list reloads, so a filter change that leaves Chats to
 * show keeps the period.
 */
export function ChatDateViews({
  view,
  onViewChange,
  chats,
  loading,
  rowProps,
}: {
  view: CalendarView;
  onViewChange: (view: DateView) => void;
  chats: Array<ChatResponse>;
  loading: boolean;
  rowProps: ChatRowProps;
}) {
  const calendar = useCalendar(view, onViewChange);
  const byDay = React.useMemo(() => groupChatsByDay(chats), [chats]);
  const View = VIEWS[view];

  return (
    <>
      <PeriodNav
        label={periodLabel(view, calendar.cursor)}
        onShift={calendar.shift}
      />
      <View
        calendar={calendar}
        byDay={byDay}
        rowProps={rowProps}
        loading={loading}
      />
    </>
  );
}
