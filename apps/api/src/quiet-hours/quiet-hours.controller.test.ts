import { UnprocessableEntityException } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/postgres-js';

import { type QuietHours } from '../db/schema';
import { TenantDbService, type Db } from '../db/tenant-db.service';
import { QuietHoursController } from './quiet-hours.controller';
import { QuietHoursService } from './window/quiet-hours.service';

const stored: QuietHours = {
  userId: 'owner-1',
  startMinute: 1380,
  endMinute: 420,
  createdAt: new Date('2026-12-01T00:00:00.000Z'),
  updatedAt: new Date('2026-12-02T00:00:00.000Z'),
};

function controller(row: QuietHours | undefined) {
  const db: Db = drizzle.mock();

  const service = new QuietHoursService(
    new TenantDbService({
      transaction: async <T>(callback: (tx: Db) => Promise<T>) => callback(db),
    }),
  );

  vi.spyOn(service, 'getForOwner').mockResolvedValue(row);
  const set = vi.spyOn(service, 'setForOwner').mockResolvedValue(row ?? stored);
  const clear = vi.spyOn(service, 'clearForOwner').mockResolvedValue();

  return { subject: new QuietHoursController(service), set, clear };
}

describe('QuietHoursController', () => {
  it('returns the window as the bounds only', async () => {
    await expect(
      controller(stored).subject.getQuietHours('owner-1'),
    ).resolves.toStrictEqual({ window: { startMinute: 1380, endMinute: 420 } });
  });

  it('reports no window for an owner who never set one', async () => {
    await expect(
      controller(undefined).subject.getQuietHours('owner-1'),
    ).resolves.toStrictEqual({ window: null });
  });

  it('rejects equal bounds with 422 and stores nothing', async () => {
    const { subject, set } = controller(stored);

    await expect(
      subject.setQuietHours('owner-1', { startMinute: 420, endMinute: 420 }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(set).not.toHaveBeenCalled();
  });

  it('sets the caller window from the two bounds alone', async () => {
    const { subject, set } = controller(stored);

    await expect(
      subject.setQuietHours('owner-1', { startMinute: 1380, endMinute: 420 }),
    ).resolves.toStrictEqual({ window: { startMinute: 1380, endMinute: 420 } });
    expect(set).toHaveBeenCalledWith('owner-1', {
      startMinute: 1380,
      endMinute: 420,
    });
  });

  it('clears the caller window', async () => {
    const { subject, clear } = controller(stored);

    await subject.clearQuietHours('owner-1');

    expect(clear).toHaveBeenCalledWith('owner-1');
  });
});
