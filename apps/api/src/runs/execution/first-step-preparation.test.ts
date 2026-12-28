import { type PreparedAttemptContext } from '../run-execution.service';
import { asDouble } from '../../testing/support';
import { hasAuthoredNotice } from './first-step-preparation';

const itemOf = (producer: string) => ({
  type: 'data-context',
  data: {
    v: 1,
    producer,
    form: 'notice',
    runId: '11111111-1111-4111-8111-111111111111',
    payload: {},
    text: 'x',
  },
});

const contextOf = (
  triggerParts: ReadonlyArray<unknown> | undefined,
  stagedParts: ReadonlyArray<unknown> = [],
) => asDouble<PreparedAttemptContext>({ triggerParts, stagedParts });

describe('hasAuthoredNotice', () => {
  it.each(['job', 'monitor', 'chat-message'])(
    'finds a stored or staged `%s` item',
    (producer) => {
      expect(hasAuthoredNotice(contextOf([itemOf(producer)]))).toBe(true);
      expect(hasAuthoredNotice(contextOf(undefined, [itemOf(producer)]))).toBe(
        true,
      );
    },
  );

  it('ignores the items of other producers and other parts', () => {
    expect(
      hasAuthoredNotice(
        contextOf([{ type: 'text', text: 'x' }], [itemOf('temporal')]),
      ),
    ).toBe(false);
  });
});
