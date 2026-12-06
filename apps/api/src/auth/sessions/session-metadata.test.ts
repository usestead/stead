import { Socket } from 'node:net';

import { getSessionMetadata } from './session-metadata';

describe('getSessionMetadata', () => {
  it('caps the user agent and prefers the address resolved by Express', () => {
    const userAgent = 'a'.repeat(512);
    const socket = new Socket();

    vi.spyOn(socket, 'remoteAddress', 'get').mockReturnValue('192.0.2.2');

    expect(
      getSessionMetadata({
        headers: { 'user-agent': userAgent + 'trailing text' },
        ip: '192.0.2.1',
        socket,
      }),
    ).toEqual({ userAgent, ip: '192.0.2.1' });
  });
});
