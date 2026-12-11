import {
  DEFAULT_PERMISSION_MODE,
  admitDerivedCall,
  admitPermission,
} from '../../tools/permissions';
import type { ToolContext } from '../../tools/types';

/**
 * A watch cannot inherit a one-Run bypass for observations or disclosure. The
 * monitor tool and a `read` of each URL must both be allowed in `default`
 * mode, as they are for a Bash monitor.
 */
export function allowsGithubMonitorSource(
  context: ToolContext,
  urls: ReadonlyArray<string>,
): boolean {
  if (context.artifactReadable !== true) return false;

  const standing = { ...context, permissionMode: DEFAULT_PERMISSION_MODE };

  return urls.every((url) => {
    const tool = admitPermission(standing, (evaluate) =>
      evaluate({ toolId: 'monitor', args: { path: url } }),
    );

    if (tool?.decision !== 'allow') return false;

    const decision = admitDerivedCall(standing, {
      tool: 'read',
      args: { path: url },
    });

    if (decision !== undefined)
      context.onDerivedDecision?.({ decision, kind: 'canonical', url });

    return decision?.decision === 'allow';
  });
}
