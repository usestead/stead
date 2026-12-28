import { isCompactCommand } from '../../chats/commands';

import type { ChatDelivery } from '../../db/schema';
import type { DeliveryCause, DeliveryInput } from '../segment-delivery-close';

export function deliveryCause(
  input: DeliveryInput,
  items: ReadonlyArray<ChatDelivery>,
): DeliveryCause {
  const hasOwnerSteer = items.some(
    (item) =>
      item.producer === 'owner' &&
      item.mode === 'steer' &&
      !isCompactCommand(item),
  );

  const hasInterrupt = items.some(
    (item) => item.producer === 'owner' && item.mode === 'interrupt',
  );

  if (input.stoppedCalls !== undefined || hasInterrupt) return 'interrupt';

  if (hasOwnerSteer) return 'steer';

  const messages = items.filter((item) => !isCompactCommand(item));

  if (messages.some(({ producer }) => producer !== 'chat')) return 'notice';

  if (messages.length > 0) return 'chat';

  return 'compaction';
}
