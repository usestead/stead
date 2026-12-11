import { MONITOR_SOURCE_POINT } from '../runs/monitor-source-point';
import { BashMonitorSource } from './bash-registry/bash-monitor-source';
import { jobsFeature } from './jobs.feature';

describe('jobsFeature', () => {
  it('contributes the Bash monitor source under the bash kind', () => {
    for (const contribution of jobsFeature.contributes) contribution.stage();

    expect(
      MONITOR_SOURCE_POINT.staged().some(
        ({ kind, provider }) =>
          kind === 'bash' && provider === BashMonitorSource,
      ),
    ).toBe(true);
  });
});
