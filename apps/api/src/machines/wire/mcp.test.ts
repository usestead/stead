import { create } from '@bufbuild/protobuf';
import {
  ListServersResponseSchema,
  Transport,
} from '@workspace/machine-protocol';
import { mapMcpServers } from './mcp';

describe('MCP wire handlers', () => {
  it('maps ListServers records into the legacy result shape', () => {
    const response = create(ListServersResponseSchema, {
      servers: [
        {
          name: 'stdio',
          transport: Transport.STDIO,
          available: true,
          diagnostic: '',
        },
        {
          name: 'http',
          transport: Transport.HTTP,
          available: false,
          diagnostic: 'unset {env:TOKEN}',
        },
        {
          name: 'unknown',
          transport: Transport.UNSPECIFIED,
          available: false,
          diagnostic: '',
        },
      ],
    });

    expect(mapMcpServers(response)).toEqual([
      { name: 'stdio', transport: 'stdio', state: 'available' },
      {
        name: 'http',
        transport: 'http',
        state: 'unavailable',
        diagnostic: 'unset {env:TOKEN}',
      },
      { name: 'unknown', state: 'unavailable' },
    ]);
  });

  it('maps the URL and scope of an available entry with oauth only', () => {
    const response = create(ListServersResponseSchema, {
      servers: [
        {
          name: 'docs',
          transport: Transport.HTTP,
          available: true,
          url: 'https://mcp.example/mcp',
          oauth: { scope: 'read' },
        },
        {
          name: 'bare',
          transport: Transport.HTTP,
          available: true,
          url: 'https://mcp.example/bare',
          oauth: { scope: '' },
        },
        {
          name: 'no-url',
          transport: Transport.HTTP,
          available: true,
          url: '',
          oauth: { scope: 'read' },
        },
        {
          name: 'down',
          transport: Transport.HTTP,
          available: false,
          url: 'https://mcp.example/down',
          oauth: { scope: '' },
          diagnostic: 'refused',
        },
      ],
    });

    expect(mapMcpServers(response)).toEqual([
      {
        name: 'docs',
        transport: 'http',
        state: 'available',
        oauth: { url: 'https://mcp.example/mcp', scope: 'read' },
      },
      {
        name: 'bare',
        transport: 'http',
        state: 'available',
        oauth: { url: 'https://mcp.example/bare' },
      },
      { name: 'no-url', transport: 'http', state: 'available' },
      {
        name: 'down',
        transport: 'http',
        state: 'unavailable',
        diagnostic: 'refused',
      },
    ]);
  });
});
