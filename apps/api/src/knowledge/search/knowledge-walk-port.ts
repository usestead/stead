import {
  GrepScopeFailure,
  joinedPath,
  type GrepWalkPort,
  type ScopeProbe,
} from '../../sdk';
import {
  createKnowledgeWalkAdapter,
  type KnowledgeFilesystemBinding,
} from '../knowledge-filesystem';
import { mapKnowledgeResolutionFailure } from '../knowledge-locator';

export function createKnowledgeWalkPort(
  binding: KnowledgeFilesystemBinding,
  prefixPath: string,
  signal: AbortSignal | undefined,
): GrepWalkPort {
  const adapter = createKnowledgeWalkAdapter(binding);

  return {
    followsLinks: false,
    async list(rel) {
      try {
        return await adapter.listWalk(joinedPath(prefixPath, rel), signal);
      } catch (error) {
        throw new GrepScopeFailure(mapKnowledgeResolutionFailure(error));
      }
    },
    async open(rel) {
      try {
        return await adapter.openWalk(joinedPath(prefixPath, rel), signal);
      } catch (error) {
        throw new GrepScopeFailure(mapKnowledgeResolutionFailure(error));
      }
    },
  };
}

export async function probeKnowledgePath(
  binding: KnowledgeFilesystemBinding,
  prefixPath: string,
  signal: AbortSignal | undefined,
): Promise<ScopeProbe> {
  try {
    const kind = await createKnowledgeWalkAdapter(binding).inspectWalk(
      prefixPath,
      signal,
    );

    return { kind };
  } catch (error) {
    const result = mapKnowledgeResolutionFailure(error);

    return result.type === 'not_found' ? { kind: 'missing' } : { result };
  }
}
