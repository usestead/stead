import { type Run } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import { asDouble } from '../../testing/support';
import * as replyFinalizer from '../run-reply-finalizer';
import { RunEventsRepository } from '../runs-repository';
import { AttemptSettlement } from './attempt-settlement.service';

type Dependencies = ConstructorParameters<typeof AttemptSettlement>;

describe('AttemptSettlement.settleAtClaim', () => {
  afterEach(() => vi.restoreAllMocks());

  function make() {
    vi.spyOn(replyFinalizer, 'finalizeRunReply').mockResolvedValue(undefined);

    const append = vi
      .spyOn(RunEventsRepository.prototype, 'append')
      .mockResolvedValue(asDouble({}));

    const enqueueMessageReply = vi.fn(() => Promise.resolve());

    const settlement = new AttemptSettlement(
      asDouble<Dependencies[0]>({ config: { models: [] } }),
      asDouble<Dependencies[1]>({}),
      asDouble<Dependencies[2]>({ enqueueMessageReply }),
    );

    return { append, enqueueMessageReply, settlement };
  }

  const tx = asDouble<Db>({});

  it('enqueues what the Run owes to another Chat, in the claim transaction', async () => {
    const { append, enqueueMessageReply, settlement } = make();
    const run = asDouble<Run>({ id: 'run-1', status: 'expired' });

    await settlement.settleAtClaim(tx, run, 'expired', 'too late');

    expect(append).toHaveBeenCalledExactlyOnceWith('run-1', 'run.expired', {
      message: 'too late',
    });
    expect(enqueueMessageReply).toHaveBeenCalledExactlyOnceWith(tx, run);
    expect(append).toHaveBeenCalledBefore(enqueueMessageReply);
  });

  it('enqueues nothing for a Run that the claim did not end', async () => {
    const { enqueueMessageReply, settlement } = make();

    await settlement.settleAtClaim(tx, undefined, 'expired', 'too late');

    expect(enqueueMessageReply).not.toHaveBeenCalled();
  });
});
