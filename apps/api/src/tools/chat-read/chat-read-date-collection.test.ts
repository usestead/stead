import { afterEach, describe, expect, it, vi } from 'vitest';
import { drizzle } from 'drizzle-orm/postgres-js';
import { isNumber } from '@workspace/runtime-safety';
import {
  ChatReadRepository,
  type ChatDateReadRow,
} from '../../chats/chat-read-repository';
import { readChatDateCollection } from './chat-read-date-collection';

afterEach(() => vi.restoreAllMocks());

function dateRow(index: number, title = `Chat ${index}`): ChatDateReadRow {
  return {
    chatId: `00000000-0000-0000-0000-${String(index).padStart(12, '0')}`,
    locator: `chat://${index}`,
    title,
    activityAt: '2026-09-10T12:00:00.000Z',
    messageCount: index,
    workspace: 'unbound',
    openingExcerpt: 'Opening',
    latestExcerpt: 'Latest',
    runStatus: index === 2 ? 'running_model' : 'idle',
    firstSeq: 1,
    lastSeq: index,
    inRangeCount: index,
  };
}

function fixture(rows: Array<ChatDateReadRow>, total = rows.length) {
  const repository = new ChatReadRepository(drizzle.mock());

  const listDateRows = vi
    .spyOn(repository, 'listDateRows')
    .mockImplementation((_owner, _window, offset, limit) =>
      Promise.resolve({ rows: rows.slice(offset, offset + limit), total }),
    );

  return { repository, listDateRows };
}

describe('readChatDateCollection', () => {
  it('rejects invalid date selectors before querying the repository', async () => {
    const page = fixture([dateRow(1)]);
    const result = readChatDateCollection(page.repository, 'owner', 'D2026-13');

    await expect(result).rejects.toMatchObject({ type: 'invalid_selector' });
    await expect(result).rejects.toThrow('The Chat date selector is invalid.');
    expect(page.listDateRows).not.toHaveBeenCalled();
  });

  it('rejects malformed row selectors before querying the repository', async () => {
    const page = fixture([dateRow(1)]);

    const result = await readChatDateCollection(
      page.repository,
      'owner',
      'D2026-09,1,,2',
    );

    expect(result).toMatchObject({ status: 'error', type: 'invalid_selector' });
    expect(result).toHaveProperty(
      'message',
      'The Chat date listing selector is invalid.',
    );
    expect(page.listDateRows).not.toHaveBeenCalled();
  });
  it.each(['+', '1++', '1--', '1,,2', '1,-', '1-2,'])(
    'rejects malformed row-selector syntax %s before querying rows',
    async (rowSelector) => {
      const page = fixture([dateRow(1)]);

      await expect(
        readChatDateCollection(
          page.repository,
          'owner',
          `D2026-09,${rowSelector}`,
        ),
      ).resolves.toMatchObject({ status: 'error', type: 'invalid_selector' });

      expect(page.listDateRows).not.toHaveBeenCalled();
    },
  );

  it.each(['1', '1-', '1-2', '21-25', '-1', '-12', '1+2'])(
    'accepts row-selector syntax %s',
    async (rowSelector) => {
      const page = fixture([dateRow(1), dateRow(2), dateRow(3), dateRow(4)]);

      const result = await readChatDateCollection(
        page.repository,
        'owner',
        `D2026-09,${rowSelector}`,
      );

      expect(result).toMatchObject({ status: 'success' });
      expect(page.listDateRows).toHaveBeenCalled();
    },
  );

  it('returns a selector error when disjoint date-listing rows are refused', async () => {
    const page = fixture([dateRow(1)]);

    const result = await readChatDateCollection(
      page.repository,
      'owner',
      'D2026-09,1,2',
    );

    expect(result).toMatchObject({
      status: 'error',
      type: 'invalid_selector',
    });
    expect(page.listDateRows).toHaveBeenCalledTimes(1);
  });

  it('lists the first page with date bounds and renders row metadata', async () => {
    const page = fixture(
      Array.from({ length: 25 }, (_, i) => dateRow(i + 1)),
      25,
    );

    const result = await readChatDateCollection(
      page.repository,
      'owner',
      'D2026-09,1-',
    );

    const [, window] = page.listDateRows.mock.calls[0] ?? [];

    expect(window?.after).toBeInstanceOf(Date);
    expect(window?.before).toBeInstanceOf(Date);

    expect(result).toMatchObject({
      status: 'success',
      kind: 'directory',
      path: 'chat://',
      entryCount: 25,
      shownRange: { startLine: 1, endLine: 20 },
      requestedRange: { startLine: 1, endLine: 25 },
      nextOffset: 20,
      truncated: true,
      continuationLocator: 'chat://:D2026-09,21-25',
    });

    if (result.status !== 'success') throw new Error('Expected date listing');

    expect(result.content).toContain('\n');

    expect(result.content).toContain('Chat 1');

    expect(result.content).toContain('running_model');

    expect(result.content).not.toContain('Chat 21');
  });

  it('loads the selected offset page and caps it at the explicit end', async () => {
    const page = fixture(
      Array.from({ length: 30 }, (_, i) => dateRow(i + 1)),
      30,
    );

    const result = await readChatDateCollection(
      page.repository,
      'owner',
      'D2026-09,6-8',
    );

    expect(page.listDateRows).toHaveBeenNthCalledWith(
      1,
      'owner',
      expect.anything(),
      0,
      20,
    );

    expect(page.listDateRows).toHaveBeenNthCalledWith(
      2,
      'owner',
      expect.anything(),
      5,
      3,
    );

    expect(result).toMatchObject({
      status: 'success',
      shownRange: { startLine: 6, endLine: 8 },
      requestedRange: { startLine: 6, endLine: 8 },
      truncated: false,
    });

    if (result.status !== 'success') throw new Error('Expected date listing');

    expect(result.content).toContain('Chat 6');

    expect(result.content).toContain('Chat 8');

    expect(result.content).not.toContain('Chat 9');
  });

  it('uses the fetched first page when a requested range begins at the first row', async () => {
    const rows = [dateRow(1), dateRow(2)];
    const page = fixture(rows, 2);

    const result = await readChatDateCollection(
      page.repository,
      'owner',
      'D2026,1-2',
    );

    expect(page.listDateRows).toHaveBeenCalledTimes(1);

    expect(result).toMatchObject({
      status: 'success',
      shownRange: { startLine: 1, endLine: 2 },
      truncated: false,
    });
  });

  it('returns an empty selected range when its offset is beyond the available rows', async () => {
    const page = fixture([], 3);

    const result = await readChatDateCollection(
      page.repository,
      'owner',
      'D2026,8-',
    );

    expect(page.listDateRows).toHaveBeenNthCalledWith(
      2,
      'owner',
      expect.anything(),
      7,
      0,
    );

    expect(result).toMatchObject({
      status: 'success',
      entryCount: 3,
      shownRange: null,
      requestedRange: { startLine: 8, endLine: 3 },
      truncated: false,
    });
  });

  it('retains the open-ended requested range and emits a bounded continuation', async () => {
    const page = fixture(
      Array.from({ length: 30 }, (_, i) => dateRow(i + 1)),
      30,
    );

    const result = await readChatDateCollection(
      page.repository,
      'owner',
      'D2026-09,6-',
    );

    expect(result).toMatchObject({
      status: 'success',
      shownRange: { startLine: 6, endLine: 25 },
      requestedRange: { startLine: 6, endLine: 30 },
      nextOffset: 25,
      continuationLocator: 'chat://:D2026-09,26-30',
      truncated: true,
    });
  });

  it('keeps the original requested end across date-listing continuations', async () => {
    const page = fixture(
      Array.from({ length: 60 }, (_, i) => dateRow(i + 1)),
      60,
    );

    const first = await readChatDateCollection(
      page.repository,
      'owner',
      'D2026-09,1-60',
    );

    expect(first).toMatchObject({
      shownRange: { startLine: 1, endLine: 20 },
      continuationLocator: 'chat://:D2026-09,21-60',
    });

    const second = await readChatDateCollection(
      page.repository,
      'owner',
      'D2026-09,21-60',
    );

    expect(second).toMatchObject({
      shownRange: { startLine: 21, endLine: 40 },
      continuationLocator: 'chat://:D2026-09,41-60',
    });
  });

  it('trims trailing rows to fit the result limit and reports the visible continuation', async () => {
    const page = fixture(
      Array.from({ length: 20 }, (_, i) =>
        dateRow(i + 1, `Chat ${i + 1} ${'x'.repeat(1500)}`),
      ),
      20,
    );

    const result = await readChatDateCollection(
      page.repository,
      'owner',
      'D2026-09',
    );

    expect(result).toMatchObject({ status: 'success', truncated: true });

    if (result.status !== 'success') throw new Error('Expected date listing');

    expect(result.shownRange).toMatchObject({ startLine: 1 });

    if (!isNumber(result.nextOffset))
      throw new Error('Expected a continuation offset');

    expect(result.nextOffset).toBeGreaterThan(0);

    expect(result.nextOffset).toBeLessThan(20);
    expect(result.continuationLocator).toBe(
      `chat://:D2026-09,${result.nextOffset + 1}-20`,
    );
  });

  it('returns a row-size error when even one listing row cannot fit', async () => {
    const page = fixture([dateRow(1, 'x'.repeat(20_000))]);
    await expect(
      readChatDateCollection(page.repository, 'owner', 'D2026-09'),
    ).resolves.toMatchObject({
      status: 'error',
      type: 'representation_too_large',
      message: 'A Chat date-listing row exceeds the result limit.',
    });
  });

  it.each(['1-2-3', '1+2+3', '--1', '1+-2'])(
    'rejects malformed row-selector syntax %s',
    async (rowSelector) => {
      const page = fixture([dateRow(1)]);

      await expect(
        readChatDateCollection(
          page.repository,
          'owner',
          `D2026-09,${rowSelector}`,
        ),
      ).resolves.toMatchObject({ status: 'error', type: 'invalid_selector' });

      expect(page.listDateRows).not.toHaveBeenCalled();
    },
  );

  it('rejects row selector zero', async () => {
    const page = fixture([dateRow(1)]);

    await expect(
      readChatDateCollection(page.repository, 'owner', 'D2026-09,0'),
    ).resolves.toMatchObject({
      status: 'error',
      type: 'invalid_selector',
      message: 'The Chat date listing selector is invalid.',
    });
  });
});
