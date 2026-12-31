"use client";

import type { ReactElement } from "react";
import { z } from "zod";

import {
  ToolDetails,
  type ToolPartProps,
  ToolResultFallback,
  ToolRow,
  ToolSection,
} from "@workspace/ui/components/custom/tool-row";

const inputSchema = z.object({ jobs: z.array(z.string()).optional() });

const outputSchema = z.looseObject({
  status: z.literal("success"),
  jobs: z.array(
    z.looseObject({
      job: z.string(),
      state: z.string(),
      stopped_by: z.string().optional(),
    }),
  ),
  subagents: z
    .array(
      z.looseObject({
        subagent: z.string(),
        state: z.string(),
        owner_at_work: z.boolean().optional(),
      }),
    )
    .optional(),
});

type StopResult = z.infer<typeof outputSchema>;

export type StopToolProps = ToolPartProps;

function StopTarget({
  locator,
  rows,
}: {
  locator: string;
  rows: ReadonlyArray<readonly [string, string | undefined]>;
}) {
  return (
    <li className="rounded-md bg-muted/50 p-3">
      <p className="break-all font-mono text-xs">{locator}</p>
      <ToolDetails rows={rows} />
    </li>
  );
}

function StopResultView({ output }: { output: StopResult }) {
  return (
    <ToolSection label="Stop result">
      <ul className="space-y-2">
        {output.jobs.map((job, index) => (
          <StopTarget
            key={`${job.job}-${index}`}
            locator={job.job}
            rows={[
              ["State", job.state],
              ["Stopped by", job.stopped_by],
            ]}
          />
        ))}
        {output.subagents?.map((row, index) => (
          <StopTarget
            key={`${row.subagent}-${index}`}
            locator={row.subagent}
            rows={[
              ["State", row.state],
              [
                "Not stopped",
                row.owner_at_work ? "you are at work there" : undefined,
              ],
            ]}
          />
        ))}
      </ul>
    </ToolSection>
  );
}

/** Displays the state of each job and subagent that stop returned. */
export function StopTool({
  input,
  output,
  errorText,
  state,
}: StopToolProps): ReactElement {
  const stopInput = inputSchema.safeParse(input).data;
  const result = outputSchema.safeParse(output).data;

  return (
    <ToolRow
      name="stop"
      summary={stopInput?.jobs?.slice(0, 3).join(", ")}
      input={input}
      errorText={errorText}
      state={state}
    >
      {result ? (
        <StopResultView output={result} />
      ) : (
        <ToolResultFallback output={output} />
      )}
    </ToolRow>
  );
}
