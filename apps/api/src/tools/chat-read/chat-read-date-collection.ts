import { MAX_RESULT_CODE_UNITS } from '@workspace/native-file-tools';
import { loadPackagedTemplate } from '../../prompts/template-engine';
import { CONVERSATION_HISTORY_NOTICE } from '../../chats/conversation-evidence';
import {
  type ChatDateReadRow,
  ChatReadRepository,
} from '../../chats/chat-read-repository';
import { formatChatLocator } from '../../chats/chat-locator';
import { parseChatDateWindow } from '../../chats/date-window';
import { renderChatRow } from '../../chats/chat-row';
import { measureToolResultForModel } from '../model-text';
import { placeListingSelector } from '../listing-window';
import { error } from './chat-read-utils';
import { type ToolResult } from '../types';

const PAGE_SIZE = 20;
const fits = measureToolResultForModel('read');

const renderDateEntry = loadPackagedTemplate<{
  row: string;
  runStatus: string;
  firstLocator: string;
  lastLocator: string;
  inRangeCount: number;
}>(__dirname, 'chat-date-listing-row');

type DateListingRows = {
  rows: Array<ChatDateReadRow>;
  total: number;
};

type DateListingPage = {
  dateMember: string;
  rowSelector?: string;
  offset: number;
  requestedEnd: number;
  page: DateListingRows;
};

export async function readChatDateCollection(
  repository: ChatReadRepository,
  owner: string,
  selector: string,
): Promise<ToolResult> {
  const page = await loadDateListingPage(repository, owner, selector);

  if ('status' in page) return page;

  return fitDateListingPage(page);
}

async function loadDateListingPage(
  repository: ChatReadRepository,
  owner: string,
  selector: string,
): Promise<DateListingPage | ToolResult> {
  const [dateMember = '', ...rowMembers] = selector.split(',');
  const dateWindow = parseChatDateWindow(dateMember);
  const rowSelector = rowMembers.join(',') || undefined;

  if (!dateWindow || !isDateListingRowSelector(rowSelector))
    return error(
      'invalid_selector',
      'The Chat date listing selector is invalid.',
    );

  const selected = await selectDateRows(
    repository,
    owner,
    dateWindow,
    rowSelector,
  );

  if ('status' in selected) return selected;

  return { ...selected, dateMember, rowSelector };
}

async function selectDateRows(
  repository: ChatReadRepository,
  owner: string,
  dateWindow: NonNullable<ReturnType<typeof parseChatDateWindow>>,
  rowSelector: string | undefined,
): Promise<Omit<DateListingPage, 'dateMember' | 'rowSelector'> | ToolResult> {
  const firstPage = await repository.listDateRows(
    owner,
    dateWindow,
    0,
    PAGE_SIZE,
  );

  const placed = placeListingSelector('chat://', rowSelector, firstPage.total);

  if ('refusal' in placed)
    return error(
      'invalid_selector',
      'The Chat date listing selector is invalid.',
    );

  const offset = placed.window.offset;

  const requestedEnd = Math.min(
    firstPage.total,
    offset + (placed.window.limit ?? firstPage.total - offset),
  );

  const pageLimit = Math.max(0, Math.min(PAGE_SIZE, requestedEnd - offset));

  const page =
    offset === 0
      ? pageLimit < firstPage.rows.length
        ? { ...firstPage, rows: firstPage.rows.slice(0, pageLimit) }
        : firstPage
      : await repository.listDateRows(owner, dateWindow, offset, pageLimit);

  return { offset, requestedEnd, page };
}

function isDateListingRowSelector(selector: string | undefined): boolean {
  return (
    selector === undefined ||
    /^(?:\d+(?:[+-]\d+|-)?|-\d+)(?:,(?:\d+(?:[+-]\d+|-)?|-\d+))*$/u.test(
      selector,
    )
  );
}

function fitDateListingPage(page: DateListingPage): ToolResult {
  const entries = page.page.rows.map(renderDateListingRow);

  for (let included = entries.length; included >= 0; included -= 1) {
    const result = createDateListingResult(page, entries, included);

    if (fits(result) <= MAX_RESULT_CODE_UNITS) return result;

    if (included <= 1)
      return error(
        'representation_too_large',
        'A Chat date-listing row exceeds the result limit.',
      );
  }

  return error(
    'representation_too_large',
    'The Chat date listing exceeds the result limit.',
  );
}

function createDateListingResult(
  page: DateListingPage,
  entries: Array<string>,
  included: number,
): ToolResult {
  const shownEnd = page.offset + included;

  const moreRequested = shownEnd < Math.min(page.page.total, page.requestedEnd);

  const continuationEnd = Math.min(page.requestedEnd, shownEnd + PAGE_SIZE);

  return {
    status: 'success',
    kind: 'directory',
    path: 'chat://',
    content: entries.slice(0, included).join('\n'),
    entryCount: page.page.total,
    shownRange: included
      ? { startLine: page.offset + 1, endLine: shownEnd }
      : null,
    nextOffset: moreRequested ? shownEnd : undefined,
    truncated: moreRequested,
    requestedRange: page.rowSelector
      ? { startLine: page.offset + 1, endLine: page.requestedEnd }
      : undefined,
    continuationLocator: moreRequested
      ? `chat://:D${page.dateMember.slice(1)},${shownEnd + 1}-${continuationEnd}`
      : undefined,
    notice: CONVERSATION_HISTORY_NOTICE,
  };
}

function renderDateListingRow(row: ChatDateReadRow): string {
  return renderDateEntry({
    row: renderChatRow(row),
    runStatus: row.runStatus,
    firstLocator: formatChatLocator(row.chatId, row.firstSeq),
    lastLocator: formatChatLocator(row.chatId, row.lastSeq),
    inRangeCount: row.inRangeCount,
  });
}
