import { NotFoundException } from '@nestjs/common';

import { TenantDbService } from '../db/tenant-db.service';
import { ReportsService } from './listing/reports.service';
import { ReportsController } from './reports.controller';

function controllerWhere(deleted: boolean) {
  const service = new ReportsService(
    new TenantDbService({ transaction: vi.fn() }),
  );

  const deleteOwned = vi
    .spyOn(service, 'deleteOwned')
    .mockResolvedValue(deleted);

  return { controller: new ReportsController(service), deleteOwned };
}

describe('ReportsController deleteReport', () => {
  it('answers without a body for a deleted report', async () => {
    const { controller, deleteOwned } = controllerWhere(true);

    await expect(
      controller.deleteReport('owner', 'report-1'),
    ).resolves.toBeUndefined();
    expect(deleteOwned).toHaveBeenCalledWith('owner', 'report-1');
  });

  it('answers 404 when the owner has no such report', async () => {
    const { controller } = controllerWhere(false);

    await expect(controller.deleteReport('owner', 'report-1')).rejects.toThrow(
      new NotFoundException('Report not found'),
    );
  });
});
