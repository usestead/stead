import {
  contribute,
  defineFeature,
  LOCATOR_IDENTITY_POINT,
  LOCATOR_READER_POINT,
  SEARCH_ADAPTER_POINT,
} from '../sdk';
import { readChatResource, writeChatResource } from '../tools/chat-read';

import { CHAT_LOCATOR_IDENTITY } from './chat-locator';
import { CHAT_SEARCH_ADAPTER } from './search-adapter/chat-search-adapter';

/** `chat://`: the owner's own Chats, read through `read`, and messaged
 * through `write`. */
export const chatsFeature = defineFeature({
  id: 'chats',
  dependsOn: ['tools'],
  contributes: [
    contribute(SEARCH_ADAPTER_POINT, CHAT_SEARCH_ADAPTER),
    contribute(LOCATOR_IDENTITY_POINT, CHAT_LOCATOR_IDENTITY),
    contribute(LOCATOR_READER_POINT, {
      identity: CHAT_LOCATOR_IDENTITY,
      read: (context, call) =>
        call.operation === 'write'
          ? writeChatResource(context, call.input)
          : readChatResource(context, call.operation, call.input.path),
    }),
  ],
});
