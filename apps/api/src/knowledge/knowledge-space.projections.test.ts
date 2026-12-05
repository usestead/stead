import {
  toKnowledgeSpacePage,
  toKnowledgeSpaceBindingProjection,
  toKnowledgeSpaceLogicalProjection,
} from './spaces/knowledge-space.repository';

const SPACE_ID = '6f5d8a0f-7dd3-4f6b-b6ed-9e0f0b1c2d3e';

describe('Knowledge Space projections', () => {
  const row = {
    knowledgeSpaceId: SPACE_ID,
    ownerUserId: 'hosted-owner-id',
    name: 'Personal',
  };

  it('exposes only the portable stable ID in the logical projection', () => {
    expect(toKnowledgeSpaceLogicalProjection(row)).toEqual({ id: SPACE_ID });
    expect(toKnowledgeSpaceLogicalProjection(row)).not.toHaveProperty(
      'ownerUserId',
    );
    expect(toKnowledgeSpaceLogicalProjection(row)).not.toHaveProperty('root');
    expect(toKnowledgeSpaceLogicalProjection(row)).not.toHaveProperty(
      'directory',
    );
  });

  it('keeps canonical root and derived child in the private binding projection', () => {
    expect(
      toKnowledgeSpaceBindingProjection(
        row,
        '/srv/knowledge',
        `/srv/knowledge/${SPACE_ID}`,
      ),
    ).toEqual({
      id: SPACE_ID,
      name: 'Personal',
      root: '/srv/knowledge',
      directory: `/srv/knowledge/${SPACE_ID}`,
    });
  });
});

describe('toKnowledgeSpacePage', () => {
  const rowAt = (index: number) => ({
    knowledgeSpaceId: `00000000-0000-4000-8000-00000000000${index}`,
    ownerUserId: 'owner-a',
    name: `Space ${index}`,
    createdAt: new Date(Date.UTC(2026, 7, 23, 12, index)),
    updatedAt: new Date(Date.UTC(2026, 7, 23, 12, index)),
  });

  it('has no next cursor on a short or exactly full last page', () => {
    expect(toKnowledgeSpacePage([rowAt(1)], 2)).toEqual({ rows: [rowAt(1)] });
    expect(toKnowledgeSpacePage([rowAt(1), rowAt(2)], 2)).toEqual({
      rows: [rowAt(1), rowAt(2)],
    });
    expect(toKnowledgeSpacePage([], 2)).toEqual({ rows: [] });
  });

  it('resumes exactly after the last returned row and drops the over-fetched row', () => {
    const fetched = [rowAt(1), rowAt(2), rowAt(3)];

    const page = toKnowledgeSpacePage(fetched, 2);

    expect(page.rows).toEqual([rowAt(1), rowAt(2)]);
    expect(page.rows).not.toContainEqual(rowAt(3));
    expect(page.next).toEqual({
      createdAt: rowAt(2).createdAt,
      id: rowAt(2).knowledgeSpaceId,
    });
  });
});
