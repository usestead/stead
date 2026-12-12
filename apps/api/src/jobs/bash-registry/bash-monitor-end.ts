import type { MonitorSource } from '../../runs/monitor-source';
import type { MonitorEndSink } from '../../runs/monitor-store';

/**
 * What the Bash source does when one of its monitors ends. Every Bash path that
 * ends a monitor reaches it, whether the registry or a Bash store ended it.
 * Bash keeps nothing outside its monitor rows and cursors, so there is nothing
 * to release.
 */
export const bashMonitorEnd: Pick<MonitorSource, 'end'> = {
  end: async () => {},
};

/** The end sink of every Bash store: it reaches the hook above. */
export const endBashMonitors: MonitorEndSink = (tx, ended) =>
  bashMonitorEnd.end(tx, ended);
