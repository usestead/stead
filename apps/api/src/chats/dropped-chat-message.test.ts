import { parseDroppedChatMessage } from './dropped-chat-message';

const dropped = {
  kind: 'relay',
  reason: 'write_chain_limit',
  recipientChatId: 'chat-a',
  recipientTitle: 'Release planning',
};

describe('parseDroppedChatMessage', () => {
  it.each([
    {},
    { kind: 'failure', recipientTitle: null },
    { reason: 'chat_not_found' },
    { reason: 'chat_archived' },
    { reason: 'unavailable' },
  ])('reads %o', (change) => {
    expect(parseDroppedChatMessage({ ...dropped, ...change })).toEqual({
      ...dropped,
      ...change,
    });
  });

  it('keeps only the fields that it knows', () => {
    expect(parseDroppedChatMessage({ ...dropped, body: 'x' })).toEqual(dropped);
  });

  it.each([
    { kind: 'written' },
    { reason: 'other' },
    { recipientChatId: undefined },
    { recipientTitle: undefined },
  ])('refuses %o', (change) => {
    expect(parseDroppedChatMessage({ ...dropped, ...change })).toBeUndefined();
  });

  it('refuses a payload that is no object', () => {
    expect(parseDroppedChatMessage(null)).toBeUndefined();
  });
});
