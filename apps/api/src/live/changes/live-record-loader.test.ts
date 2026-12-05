/**
 * TenantLiveRecordLoader.machine: a live Machine record is one the HTTP list
 * would show, so a status row for an unconfigured Machine, or any row while
 * Machines are disabled, is never read or pushed.
 */

import { drizzle } from 'drizzle-orm/postgres-js';

import { TenantDbService, type Db } from '../../db/tenant-db.service';
import type { MachinesConfig } from '../../instance-config/machines-config';
import { MachineConnector } from '../../machines/machine-connector.service';
import type { MachineStatusRow } from '../../machines/machines-status';
import { MachinesStatusRepository } from '../../machines/machines-status.repository';

import { TenantLiveRecordLoader } from './live-record-loader';

const MACHINES: MachinesConfig = {
  ssh: { knownHostsFile: '/etc/stead/machine_known_hosts' },
  hosts: { devl: { destination: 'box' } },
};

const ROW: MachineStatusRow = {
  name: 'devl',
  firstContactAt: new Date('2026-01-01T00:00:00Z'),
  lastContactAt: new Date('2026-01-01T00:00:00Z'),
  lastFailureAt: null,
  lastFailureReason: null,
  hubProtocolVersion: 1,
  daemonProtocolVersion: 1,
  daemonVersion: '0.4.0',
  roots: ['/srv/projects'],
  facts: null,
  factsCapturedAt: null,
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

function makeLoader(machines: MachinesConfig | undefined) {
  const tenantDb = new TenantDbService({
    transaction: async <T>(callback: (tx: Db) => Promise<T>) =>
      callback(drizzle.mock()),
  });

  const repository = new MachinesStatusRepository(drizzle.mock(), tenantDb);

  const findForLive = vi
    .spyOn(repository, 'findForLive')
    .mockImplementation((name) =>
      Promise.resolve(name === 'devl' || name === 'removed' ? ROW : undefined),
    );

  const connector = new MachineConnector({
    machines,
    hubVersion: '9.9.9',
    bindIdentity: () => Promise.resolve('match'),
  });

  return {
    loader: new TenantLiveRecordLoader(tenantDb, repository, connector),
    findForLive,
  };
}

describe('TenantLiveRecordLoader.machine', () => {
  it('returns the record of a configured Machine', async () => {
    const { loader } = makeLoader(MACHINES);

    await expect(loader.machine('devl')).resolves.toMatchObject({
      name: 'devl',
    });
  });

  it('returns nothing, without a read, for a Machine this configuration no longer lists', async () => {
    const { loader, findForLive } = makeLoader(MACHINES);

    await expect(loader.machine('removed')).resolves.toBeUndefined();
    expect(findForLive).not.toHaveBeenCalled();
  });

  it('returns nothing, without a read, while Machines are disabled', async () => {
    const { loader, findForLive } = makeLoader(undefined);

    await expect(loader.machine('devl')).resolves.toBeUndefined();
    expect(findForLive).not.toHaveBeenCalled();
  });
});
