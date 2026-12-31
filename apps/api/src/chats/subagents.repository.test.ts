import { type Db } from '../db/tenant-db.service';
import { asDouble } from '../testing/support';
import { SubagentsRepository } from './subagents.repository';

describe('SubagentsRepository.countLive', () => {
  it.each([
    [[{ live: 3 }], 3],
    [[], 0],
  ])('counts from %j', async (rows, live) => {
    const steps = {
      from: () => steps,
      innerJoin: () => steps,
      where: () => Promise.resolve(rows),
    };

    const db = asDouble<Db>({ select: () => steps });

    expect(await new SubagentsRepository(db).countLive('chat-1', 'o')).toBe(
      live,
    );
  });
});
