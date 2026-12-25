"use client";

import type { ReactElement } from "react";
import { z } from "zod";

import {
  numberLines,
  SourceLines,
} from "@workspace/ui/components/custom/source-lines";
import {
  ToolDetails,
  type ToolPartProps,
  ToolResultFallback,
  ToolRow,
  ToolSection,
  ToolText,
} from "@workspace/ui/components/custom/tool-row";

const inputSchema = z.object({
  path: z.string(),
  content: z.string(),
  replace: z.boolean().optional(),
});

/** Loose: the runner's oversize cap may add `truncationNotice`. */
const outputSchema = z.looseObject({
  status: z.literal("success"),
  created: z.literal(true).optional(),
  replaced: z.literal(true).optional(),
  lineCount: z.number().optional(),
  delivery: z.enum(["started", "steered", "queued"]).optional(),
  truncationNotice: z.string().optional(),
});

type WriteOutput = z.infer<typeof outputSchema>;

/** A write on a Chat locator sends its content as a message to that Chat. The
 *  path decides, because the row also shows before a result and after a refusal. */
const isMessage = (path: string) => /^chat:\/\//iu.test(path);

const DELIVERY_TEXT = {
  started: "Sent, and it started a Run",
  steered: "Sent to the Run in progress",
  queued: "Sent, and it waits for a later Run",
} as const;

function resultText({ delivery, replaced }: WriteOutput): string {
  if (delivery !== undefined) return DELIVERY_TEXT[delivery];

  return replaced ? "Replaced the file" : "Created the file";
}

type WriteInput = z.infer<typeof inputSchema>;

/** Props for the dedicated `write` tool row. */
export type WriteToolProps = ToolPartProps;

/** The submitted content. A message is plain text, never Markdown. A file is
 *  numbered from line 1. It is the whole file, so the result's line count
 *  matches unless a part stored before `lineCount` omitted it. */
function WriteContent({
  input,
  lineCount,
}: {
  input: WriteInput;
  lineCount?: number;
}) {
  if (isMessage(input.path)) {
    return <ToolText label="Message" text={input.content} />;
  }

  const lines = numberLines(input.content);
  const count = lineCount ?? lines.length;

  return (
    <ToolSection
      label={input.replace ? "Replace contents" : "New file"}
      aside={`${count} ${count === 1 ? "line" : "lines"}`}
    >
      {lines.length === 0 ? (
        <p className="text-muted-foreground text-sm">Empty file.</p>
      ) : (
        <SourceLines lines={lines} label="Written content" path={input.path} />
      )}
    </ToolSection>
  );
}

/**
 * Renders a native `write` invocation: the content written with its line
 * numbers (shown while the write runs and after a failure), then whether the
 * file was created or replaced. A write on a Chat locator shows the message and
 * its delivery instead.
 *
 * @summary displays a file write or a message to a Chat in a tool row
 */
export function WriteTool({
  input,
  output,
  errorText,
  state,
}: WriteToolProps): ReactElement {
  const write = inputSchema.safeParse(input).data;
  const result = outputSchema.safeParse(output).data;

  return (
    <ToolRow
      name="write"
      summary={write?.path}
      input={input}
      errorText={errorText}
      state={state}
      showInput={write === undefined}
      preview={
        write ? (
          <WriteContent input={write} lineCount={result?.lineCount} />
        ) : null
      }
    >
      {result ? (
        <ToolDetails
          rows={[
            ["Result", resultText(result)],
            ["Note", result.truncationNotice],
          ]}
        />
      ) : (
        <ToolResultFallback output={output} />
      )}
    </ToolRow>
  );
}
