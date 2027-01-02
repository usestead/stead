/**
 * The `schedule` context-item producer: the instruction of a due schedule, as
 * the model of the Run that it starts reads it (scheduled-runs D4). The item
 * is part of the host message from its creation, so a retry and a Regenerate
 * keep it.
 */

import {
  isString,
  neutralizeReservedDelimiters,
} from '@workspace/runtime-safety';

import { formatTemporalAnchor } from '../prompts/temporal-anchor';
import { loadPackagedTemplate } from '../prompts/template-engine';
import { chatTitleLabel } from './chat-row';
import {
  isContextItemPart,
  type AuthoredContextItemPart,
} from './context-item';
import { createRenderedContextItem } from './context-item-shared';

const renderSchedule = loadPackagedTemplate<{
  readonly number: number;
  readonly title: string;
  readonly planned: string;
  readonly next: string | undefined;
  readonly instruction: string;
}>(__dirname, 'schedule-notice');

/** An instant as the temporal anchor shows it, with the zone. */
export function formatScheduleTime(instant: Date, timeZone: string): string {
  const { systemTime, systemTimezone } = formatTemporalAnchor(
    instant,
    timeZone,
  );

  return `${systemTime} [${systemTimezone}]`;
}

const escapeText = (text: string) =>
  neutralizeReservedDelimiters(text).replaceAll(
    /<(?=\s*(?:\/\s*)?schedule-instruction(?![\w.:-]))/giu,
    '&lt;',
  );

export function createScheduleItem(input: {
  readonly runId: string;
  readonly schedule: {
    readonly seq: number;
    readonly title: string;
    readonly prompt: string;
    readonly timeZone: string;
  };
  readonly plannedAt: Date;
  readonly nextAt: Date | undefined;
}): AuthoredContextItemPart {
  const { runId, schedule, plannedAt, nextAt } = input;
  const { seq, title, prompt, timeZone } = schedule;

  return createRenderedContextItem({
    producer: 'schedule',
    form: 'notice',
    runId,
    payload: {
      number: seq,
      title,
      instruction: prompt,
      plannedAt: plannedAt.toISOString(),
      timeZone,
    },
    body: renderSchedule({
      number: seq,
      title: escapeText(chatTitleLabel(title)),
      planned: formatScheduleTime(plannedAt, timeZone),
      next: nextAt && formatScheduleTime(nextAt, timeZone),
      instruction: escapeText(prompt),
    }),
  });
}

/** The instruction in a host message that a schedule made, or undefined. */
export function scheduleInstructionOf(
  parts: ReadonlyArray<unknown>,
): string | undefined {
  for (const part of parts) {
    if (!isContextItemPart(part) || part.data.producer !== 'schedule') continue;

    const { instruction } = part.data.payload;

    if (isString(instruction)) return instruction;
  }

  return undefined;
}
