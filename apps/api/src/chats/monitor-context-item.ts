import { loadPackagedTemplate } from '../prompts/template-engine';
import { type AuthoredContextItemPart } from './context-item';
import { createRenderedContextItem } from './context-item-shared';

export type MonitorStreamExcerpt = {
  readonly locator: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly unavailable: boolean;
  readonly omitted: boolean;
  readonly truncated: boolean;
};

const renderMonitorNotice = loadPackagedTemplate<{
  locator: string;
  streams: ReadonlyArray<MonitorStreamExcerpt>;
}>(__dirname, 'monitor-notice');

export function createMonitorNoticeItem(input: {
  runId: string;
  id: string;
  locator: string;
  streams: ReadonlyArray<MonitorStreamExcerpt>;
}): AuthoredContextItemPart {
  return createRenderedContextItem({
    producer: 'monitor',
    form: 'notice',
    runId: input.runId,
    payload: { id: input.id, locator: input.locator },
    body: renderMonitorNotice(input),
  });
}
