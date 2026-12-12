import { defineExtensionPoint } from '../features/extension-point';
import type { MonitorSource } from './monitor-source';

/**
 * One monitor source a feature contributes. `provider` is the Nest provider
 * class of a `MonitorSource`; the Run worker builds it with the worker's
 * dependencies. A source's contribution order is its claim order: the first
 * source that claims a path attaches it.
 */
export type MonitorSourceContribution = {
  /** The `monitors.source_kind` value this source owns. */
  readonly kind: string;
  readonly provider: new (...args: Array<never>) => MonitorSource;
};

export const MONITOR_SOURCE_POINT =
  defineExtensionPoint<MonitorSourceContribution>('monitor-source', {
    validate: (contributions) => {
      const kinds = new Set<string>();

      for (const { kind } of contributions) {
        if (kinds.has(kind)) {
          throw new Error(
            `Monitor source install failed: duplicate kind "${kind}".`,
          );
        }

        kinds.add(kind);
      }
    },
  });
