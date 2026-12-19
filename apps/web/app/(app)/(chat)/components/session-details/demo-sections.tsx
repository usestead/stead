"use client";

// Demo sections: static sample values, marked with a `demo` chip where they
// are mounted, so the sidebar can be judged with several sections before the
// data exists. Each is replaced by its real section, then this file goes.

import { DemoChip } from "@/app/shell/soon-chip";

import type { SectionView } from "./section-list";

function ValueRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between px-2 py-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono text-xs">{value}</span>
    </div>
  );
}

function UsageBar() {
  return (
    <span className="relative block h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <span className="block h-full w-1/9 rounded-full bg-foreground" />
      <span className="absolute inset-y-0 left-3/4 w-px bg-destructive" />
    </span>
  );
}

/** TODO(#1355): the open chat's context-window fill, compaction threshold,
 *  and token/cost totals instead of these sample values. */
export function DemoContextSection() {
  return (
    <>
      <div className="space-y-1.5 px-2 pb-2">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Context window</span>
          <span>11%</span>
        </div>
        <UsageBar />
        <div className="flex justify-between font-mono text-xs text-muted-foreground">
          <span>14.2k used</span>
          <span>compaction 96k</span>
          <span>128k</span>
        </div>
      </div>
      <ValueRow label="Input" value="14k" />
      <ValueRow label="Output" value="213" />
      <ValueRow label="Estimated cost" value="$0.037" />
    </>
  );
}

/** TODO(#1355): the real fill percentage. */
export function DemoContextSummary() {
  return (
    <span className="flex items-center gap-2">
      11%
      <span className="w-8">
        <UsageBar />
      </span>
    </span>
  );
}

export const demoContextView = {
  title: "Context",
  badge: <DemoChip />,
  summary: <DemoContextSummary />,
  content: <DemoContextSection />,
} satisfies SectionView;
