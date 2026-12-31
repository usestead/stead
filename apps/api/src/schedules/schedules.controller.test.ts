import type { SchedulesService } from './owner/schedules.service';
import { SchedulesController } from './schedules.controller';

const chatId = '0198a1c2-0000-7000-8000-000000000001';
const scheduleId = '0198a1c2-0000-7000-8000-000000000002';

const schedule = {
  id: scheduleId,
  number: 1,
  chatId,
  title: 'Pull requests',
  prompt: 'Summarize them.',
  at: null,
  cron: '0 8 * * *',
  timeZone: 'Europe/Madrid',
  nextAt: new Date(0),
  pausedAt: null,
  problem: null,
};

function setup() {
  const schedules = {
    listOfChat: vi
      .fn<SchedulesService['listOfChat']>()
      .mockResolvedValue([schedule]),
    listOwned: vi
      .fn<SchedulesService['listOwned']>()
      .mockResolvedValue([{ ...schedule, chatTitle: 'Work' }]),
    setPaused: vi
      .fn<SchedulesService['setPaused']>()
      .mockResolvedValue(schedule),
    remove: vi.fn<SchedulesService['remove']>().mockResolvedValue(undefined),
  };

  return { controller: new SchedulesController(schedules), schedules };
}

describe('SchedulesController', () => {
  it('lists the schedules of one Chat for the caller', async () => {
    const { controller, schedules } = setup();

    await expect(
      controller.listChatSchedules('user-1', chatId),
    ).resolves.toEqual({ items: [schedule] });
    expect(schedules.listOfChat).toHaveBeenCalledExactlyOnceWith(
      chatId,
      'user-1',
    );
  });

  it('lists every schedule of the caller', async () => {
    const { controller, schedules } = setup();

    await expect(controller.listSchedules('user-1')).resolves.toEqual({
      items: [{ ...schedule, chatTitle: 'Work' }],
    });
    expect(schedules.listOwned).toHaveBeenCalledExactlyOnceWith('user-1');
  });

  it.each([true, false])('passes paused %s of the body on', async (paused) => {
    const { controller, schedules } = setup();

    await expect(
      controller.changeSchedule('user-1', scheduleId, { paused }),
    ).resolves.toEqual(schedule);
    expect(schedules.setPaused).toHaveBeenCalledExactlyOnceWith(
      scheduleId,
      'user-1',
      paused,
    );
  });

  it('deletes one schedule of the caller', async () => {
    const { controller, schedules } = setup();

    await expect(
      controller.deleteSchedule('user-1', scheduleId),
    ).resolves.toBeUndefined();
    expect(schedules.remove).toHaveBeenCalledExactlyOnceWith(
      scheduleId,
      'user-1',
    );
  });
});
