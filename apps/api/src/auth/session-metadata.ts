import type { Request } from 'express';

export type SessionMetadata = {
  userAgent?: string;
  ip?: string;
};

const USER_AGENT_MAX_LENGTH = 512;

export function getSessionMetadata(
  request: Pick<Request, 'headers' | 'ip' | 'socket'>,
): SessionMetadata {
  return {
    userAgent: request.headers['user-agent']?.slice(0, USER_AGENT_MAX_LENGTH),
    ip: request.ip ?? request.socket.remoteAddress,
  };
}
