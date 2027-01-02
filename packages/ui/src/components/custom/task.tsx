"use client";

import type { ReactElement, ReactNode } from "react";
import { z } from "zod";

import {
  type ToolPartProps,
  ToolResultFallback,
  ToolRow,
  ToolSection,
  ToolText,
} from "@workspace/ui/components/custom/tool-row";

const inputSchema = z.object({ title: z.string(), prompt: z.string() });

const outputSchema = z.looseObject({
  status: z.literal("success"),
  path: z.templateLiteral(["chat://", z.uuid()]),
});

export type TaskToolProps = ToolPartProps & {
  /** Renders the link to the Chat that the call created. */
  renderChatLink: (chatId: string, title: string | null) => ReactNode;
};

/**
 * A `task` call: the task as the assistant gave it, and the way to the subagent
 * that works on it. The result arrives in the Chat later, as a message.
 *
 * @summary the task a call delegated, with a link to its subagent
 */
export function TaskTool({
  input,
  output,
  errorText,
  state,
  renderChatLink,
}: TaskToolProps): ReactElement {
  const task = inputSchema.safeParse(input).data;
  const result = outputSchema.safeParse(output).data;

  return (
    <ToolRow
      name="task"
      summary={task?.title}
      input={input}
      errorText={errorText}
      state={state}
      showInput={task === undefined}
      preview={task ? <ToolText label="Task" text={task.prompt} /> : null}
    >
      {result ? (
        <ToolSection label="Subagent">
          <p className="text-sm [&_a]:underline [&_a]:underline-offset-4">
            {renderChatLink(
              result.path.slice("chat://".length),
              task?.title ?? null,
            )}
          </p>
        </ToolSection>
      ) : (
        <ToolResultFallback output={output} />
      )}
    </ToolRow>
  );
}
