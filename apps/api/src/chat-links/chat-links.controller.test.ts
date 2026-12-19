import type { ChatLinksService } from './owner/chat-links.service';
import { ChatLinksController } from './chat-links.controller';

const chatId = '0198a1c2-0000-7000-8000-000000000001';
const linkId = '0198a1c2-0000-7000-8000-000000000002';
const scope = { chatId, ownerUserId: 'user-1' };

const link = {
  id: linkId,
  url: 'https://github.com/usestead/stead/pull/7',
  number: 7,
  origin: 'owner' as const,
  createdAt: new Date(0),
  status: null,
};

function setup(created: boolean) {
  const links = {
    list: vi.fn<ChatLinksService['list']>().mockResolvedValue([link]),
    add: vi.fn<ChatLinksService['add']>().mockResolvedValue({ created, link }),
    remove: vi.fn<ChatLinksService['remove']>().mockResolvedValue(undefined),
  };

  return { controller: new ChatLinksController(links), links };
}

describe('ChatLinksController', () => {
  it('lists the links of the Chat the caller owns', async () => {
    const { controller, links } = setup(true);

    await expect(controller.listChatLinks('user-1', chatId)).resolves.toEqual({
      items: [link],
    });
    expect(links.list).toHaveBeenCalledExactlyOnceWith(scope);
  });

  it.each([
    [true, 201],
    [false, 200],
  ])('answers an add that created %s with %i', async (created, code) => {
    const { controller, links } = setup(created);
    const status = vi.fn();

    await expect(
      controller.addChatLink('user-1', chatId, { url: link.url }, { status }),
    ).resolves.toEqual(link);
    expect(status).toHaveBeenCalledExactlyOnceWith(code);
    expect(links.add).toHaveBeenCalledExactlyOnceWith(scope, link.url);
  });

  it('removes one link of the Chat the caller owns', async () => {
    const { controller, links } = setup(true);

    await expect(
      controller.removeChatLink('user-1', chatId, linkId),
    ).resolves.toBeUndefined();
    expect(links.remove).toHaveBeenCalledExactlyOnceWith(scope, linkId);
  });
});
