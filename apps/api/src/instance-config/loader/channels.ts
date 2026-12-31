import { InstanceConfigError } from '@workspace/config-interpolation';

import type { RawInstanceConfig, SteadConfig } from '../stead-config';
import {
  type LoaderContext,
  resolveInterpolatedString,
  resolveWholeValueSecret,
} from './primitives';

const TELEGRAM_API_ORIGIN = 'https://api.telegram.org';

/** What BotFather issues: the bot id, a colon, and the secret. */
const TELEGRAM_TOKEN = /^(\d{1,20}):\S+$/u;

/** Resolves `channels`; an absent entry leaves that channel off. */
export function resolveChannelsConfig(
  raw: RawInstanceConfig | undefined,
  context: LoaderContext,
): SteadConfig['channels'] {
  const telegram = raw?.channels?.telegram;

  if (telegram === undefined) return {};

  const token = resolveWholeValueSecret(
    'channels.telegram.token',
    telegram.token,
    context,
  );

  const botId = TELEGRAM_TOKEN.exec(token)?.[1];

  if (botId === undefined) {
    throw new InstanceConfigError(
      'channels.telegram.token: must resolve to a bot token such as <bot id>:<secret>',
    );
  }

  return {
    telegram: {
      token,
      botId,
      apiOrigin: resolveOrigin(
        resolveInterpolatedString(
          telegram.apiOrigin ?? TELEGRAM_API_ORIGIN,
          'channels.telegram.apiOrigin',
          context.env,
        ),
      ),
    },
  };
}

function resolveOrigin(value: string): string {
  const url = URL.parse(value);

  if (
    url === null ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.href !== `${url.origin}/`
  ) {
    throw new InstanceConfigError(
      'channels.telegram.apiOrigin: must be an http(s) origin without a path',
    );
  }

  return url.origin;
}
