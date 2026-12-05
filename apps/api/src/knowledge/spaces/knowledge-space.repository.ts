/**
 * Knowledge Space persistence and projection boundaries.
 *
 * PostgreSQL stores only tenant-owned authority metadata. Filesystem roots and
 * stable-ID child paths are local bindings and never enter these projections.
 */

import { and, asc, eq, gt, or } from 'drizzle-orm';

import {
  knowledgeSpaces,
  type KnowledgeSpace,
} from '../../db/schema/knowledge-spaces';
import { type Db } from '../../db/tenant-db.service';
import type { KnowledgeSpaceCursor } from '../knowledge-space.cursor';

export type KnowledgeSpaceLogicalProjection = {
  id: string;
};

export type KnowledgeSpaceApiProjection = {
  id: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
};

export type KnowledgeSpaceBindingProjection = {
  id: string;
  name: string;
  root: string;
  directory: string;
};

export function toKnowledgeSpaceLogicalProjection(
  space: Pick<KnowledgeSpace, 'knowledgeSpaceId'>,
): KnowledgeSpaceLogicalProjection {
  return { id: space.knowledgeSpaceId };
}

export function toKnowledgeSpaceApiProjection(
  space: Pick<
    KnowledgeSpace,
    'knowledgeSpaceId' | 'name' | 'createdAt' | 'updatedAt'
  >,
): KnowledgeSpaceApiProjection {
  return {
    id: space.knowledgeSpaceId,
    name: space.name,
    createdAt: space.createdAt,
    updatedAt: space.updatedAt,
  };
}

export function toKnowledgeSpaceBindingProjection(
  space: Pick<KnowledgeSpace, 'knowledgeSpaceId' | 'name'>,
  root: string,
  directory: string,
): KnowledgeSpaceBindingProjection {
  return {
    id: space.knowledgeSpaceId,
    name: space.name,
    root,
    directory,
  };
}

/** One page of owner rows; `next` resumes after the page's last row and is
 *  absent on the last page. */
export type KnowledgeSpacePage = {
  rows: Array<KnowledgeSpace>;
  next?: KnowledgeSpaceCursor;
};

/** Cuts the `limit + 1` over-fetch back to `limit` rows, and derives `next`
 *  from the last kept row only when that extra row proved a later page exists. */
export function toKnowledgeSpacePage(
  fetched: Array<KnowledgeSpace>,
  limit: number,
): KnowledgeSpacePage {
  const rows = fetched.slice(0, limit);
  const last = rows.at(-1);

  if (fetched.length <= limit || last === undefined) return { rows };

  return {
    rows,
    next: { createdAt: last.createdAt, id: last.knowledgeSpaceId },
  };
}

export class KnowledgeSpaceRepository {
  constructor(private readonly db: Db) {}

  async findByIdForOwner(
    knowledgeSpaceId: string,
    ownerUserId: string,
  ): Promise<KnowledgeSpace | undefined> {
    const [row] = await this.db
      .select()
      .from(knowledgeSpaces)
      .where(
        and(
          eq(knowledgeSpaces.knowledgeSpaceId, knowledgeSpaceId),
          eq(knowledgeSpaces.ownerUserId, ownerUserId),
        ),
      )
      .limit(1);

    return row;
  }

  /**
   * Returns at most `limit` rows and the cursor of the next page. It fetches
   * one extra row to learn whether a next page exists, without counting or
   * materializing an uncapped inventory; that row never leaves this method.
   */
  async listForOwnerPage(
    ownerUserId: string,
    limit: number,
    after?: KnowledgeSpaceCursor,
  ): Promise<KnowledgeSpacePage> {
    const conditions = [eq(knowledgeSpaces.ownerUserId, ownerUserId)];

    if (after !== undefined) {
      conditions.push(
        or(
          gt(knowledgeSpaces.createdAt, after.createdAt),
          and(
            eq(knowledgeSpaces.createdAt, after.createdAt),
            gt(knowledgeSpaces.knowledgeSpaceId, after.id),
          ),
        )!,
      );
    }

    const fetched = await this.db
      .select()
      .from(knowledgeSpaces)
      .where(and(...conditions))
      .orderBy(
        asc(knowledgeSpaces.createdAt),
        asc(knowledgeSpaces.knowledgeSpaceId),
      )
      .limit(limit + 1);

    return toKnowledgeSpacePage(fetched, limit);
  }

  async create(input: {
    knowledgeSpaceId: string;
    ownerUserId: string;
    name: string;
  }): Promise<KnowledgeSpace> {
    const [created] = await this.db
      .insert(knowledgeSpaces)
      .values(input)
      .returning();

    if (created === undefined) {
      throw new Error('Knowledge Space was not created');
    }

    return created;
  }

  async updateName(
    knowledgeSpaceId: string,
    ownerUserId: string,
    name: string,
  ): Promise<KnowledgeSpace | undefined> {
    const [updated] = await this.db
      .update(knowledgeSpaces)
      .set({ name, updatedAt: new Date() })
      .where(
        and(
          eq(knowledgeSpaces.knowledgeSpaceId, knowledgeSpaceId),
          eq(knowledgeSpaces.ownerUserId, ownerUserId),
        ),
      )
      .returning();

    return updated;
  }
}
