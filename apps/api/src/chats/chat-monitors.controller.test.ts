import type { MonitorService } from '../runs/monitor.service';
import { ChatMonitorsController } from './chat-monitors.controller';

const chatId = '0198a1c2-0000-7000-8000-000000000001';
const monitorId = '0198a1c2-0000-7000-8000-000000000002';

function setup() {
  const monitors = {
    inspect: vi.fn().mockResolvedValue([{ id: monitorId, state: 'denied' }]),
    stop: vi.fn<MonitorService['stop']>().mockResolvedValue(undefined),
  };

  return { controller: new ChatMonitorsController(monitors), monitors };
}

describe('ChatMonitorsController', () => {
  it('lists the monitors of the Chat the caller owns', async () => {
    const { controller, monitors } = setup();

    await expect(
      controller.listChatMonitors('user-1', chatId),
    ).resolves.toEqual({ items: [{ id: monitorId, state: 'denied' }] });
    expect(monitors.inspect).toHaveBeenCalledExactlyOnceWith({
      chatId,
      ownerUserId: 'user-1',
    });
  });

  it('stops one monitor in the Chat the caller owns', async () => {
    const { controller, monitors } = setup();

    await expect(
      controller.stopChatMonitor('user-1', chatId, monitorId),
    ).resolves.toBeUndefined();
    expect(monitors.stop).toHaveBeenCalledExactlyOnceWith(
      { chatId, ownerUserId: 'user-1' },
      monitorId,
    );
  });
});
