import { asDouble } from '../testing/support';
import type { ToolContext } from '../tools/types';
import { MonitorRegistry } from './monitor-registry';
import type { MonitorSource } from './monitor-source';

const context = asDouble<ToolContext>({});

function source(kind: 'bash', prefix: string) {
  const attach = vi
    .fn<MonitorSource['attach']>()
    .mockResolvedValue({ status: 'error', type: 'not_found' });

  return asDouble<MonitorSource>({
    kind,
    claims: (path: string) => path.startsWith(prefix),
    attach,
  });
}

describe('MonitorRegistry.attach', () => {
  it('routes a job locator to the Bash source', async () => {
    const bash = source('bash', 'job://');

    await expect(
      new MonitorRegistry([bash]).attach(context, { path: 'job://bash-1' }),
    ).resolves.toEqual({ status: 'error', type: 'not_found' });
    expect(bash.attach).toHaveBeenCalledOnce();
  });

  it('refuses a locator that no source claims', async () => {
    const bash = source('bash', 'job://');

    await expect(
      new MonitorRegistry([bash]).attach(context, {
        path: 'https://example.com/x',
      }),
    ).resolves.toEqual({ status: 'error', type: 'invalid_path' });
    expect(bash.attach).not.toHaveBeenCalled();
  });
});
